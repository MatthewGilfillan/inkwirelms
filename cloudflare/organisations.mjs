import {
  organisationBranding,
  saveOrganisationBranding,
} from './organisation-branding.mjs';
import { digest, normalizeEmail } from './auth.mjs';
import { isTeacher, limitClassAction } from './classes.mjs';
import { isManagedStudent } from './account-access.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const learnerId = (value) =>
  typeof value === 'string' &&
  (uuid.test(value) || /^[a-f0-9]{32}$/.test(value));
const codePattern = /^[A-HJ-NP-Z2-9]{32}$/;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rows = async (query) => (await query.all()).results || [];
const adult = (user) =>
  user?.emailVerified === true &&
  !isManagedStudent(user) &&
  ['teacher', 'pending'].includes(user.requestedRole);
const name = (value, max = 80) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.trim().length <= max
    ? value.trim()
    : '';
const audit = (env, org, user, action, subject = '') =>
  env.DB.prepare(
    'INSERT INTO organisation_audit(id,organisation_id,actor_id,action,subject,created_at) VALUES(?,?,?,?,?,?)',
  ).bind(
    crypto.randomUUID(),
    org,
    user.id,
    action,
    String(subject).slice(0, 160),
    Date.now(),
  );
const knownLearner = `EXISTS(SELECT 1 FROM organisation_roster r WHERE r.learner_id=l.id AND r.organisation_id=?) OR EXISTS(SELECT 1 FROM class_students s JOIN organisation_classes oc ON oc.class_id=s.class_id JOIN classes c ON c.id=s.class_id WHERE s.learner_id=l.id AND oc.organisation_id=? AND c.deleted_at IS NULL)`;
const rememberLearner = (env, org, id) =>
  env.DB.prepare(
    'INSERT OR IGNORE INTO organisation_roster(organisation_id,learner_id) VALUES(?,?)',
  ).bind(org, id);
export async function adminOrganisations(env, user) {
  if (env.ORGANISATIONS_ENABLED !== 'true' || !adult(user)) return [];
  return rows(
    env.DB.prepare(
      "SELECT o.id,o.name FROM organisations o JOIN organisation_members m ON m.organisation_id=o.id WHERE m.user_id=? AND m.role='admin' ORDER BY o.name,o.id",
    ).bind(user.id),
  );
}
async function membership(env, user, org, role) {
  if (!adult(user) || !uuid.test(org || '')) return null;
  const record = await env.DB.prepare(
    'SELECT m.role,o.name FROM organisation_members m JOIN organisations o ON o.id=m.organisation_id WHERE m.organisation_id=? AND m.user_id=?',
  )
    .bind(org, user.id)
    .first();
  return record && (!role || record.role === role) ? record : null;
}
async function orgClass(env, org, id) {
  if (!uuid.test(id || '')) return null;
  return env.DB.prepare(
    'SELECT c.id,c.name,c.subject,c.owner_id FROM classes c JOIN organisation_classes oc ON oc.class_id=c.id WHERE oc.organisation_id=? AND c.id=? AND c.deleted_at IS NULL',
  )
    .bind(org, id)
    .first();
}
async function invitation(env, user, code) {
  if (!adult(user) || !codePattern.test(code || '')) return null;
  return env.DB.prepare(
    `SELECT i.*,o.name AS organisation_name FROM organisation_invites i JOIN organisations o ON o.id=i.organisation_id
    WHERE i.code_hash=? AND i.email=? COLLATE NOCASE AND i.expires_at>? AND i.revoked_at IS NULL AND (i.accepted_by IS NULL OR i.accepted_by=?)`,
  )
    .bind(await digest(code), normalizeEmail(user.email), Date.now(), user.id)
    .first();
}

export async function handleOrganisations(
  request,
  env,
  user,
  { json, fail, readJSON },
) {
  if (env.ORGANISATIONS_ENABLED !== 'true')
    return fail(
      'Organisation access is not available yet.',
      503,
      'UNAVAILABLE',
    );
  if (!adult(user))
    return fail('Sign in with your invited staff account.', 403, 'FORBIDDEN');
  const url = new URL(request.url),
    path = url.pathname;
  if (request.method === 'GET' && path === '/api/organisations') {
    const organisations = await rows(
      env.DB.prepare(
        'SELECT o.id,o.name,m.role FROM organisations o JOIN organisation_members m ON m.organisation_id=o.id WHERE m.user_id=? ORDER BY o.name',
      ).bind(user.id),
    );
    const classes = isTeacher(user)
      ? await rows(
          env.DB.prepare(
            'SELECT c.id,c.name,oc.organisation_id AS organisationId FROM classes c LEFT JOIN organisation_classes oc ON oc.class_id=c.id WHERE c.owner_id=? AND c.deleted_at IS NULL ORDER BY c.name',
          ).bind(user.id),
        )
      : [];
    return json({ organisations, classes });
  }
  if (request.method === 'GET' && path === '/api/admin/overview') {
    const organisations = await adminOrganisations(env, user);
    const org = url.searchParams.get('organisation') || organisations[0]?.id;
    if (!organisations.some((o) => o.id === org))
      return fail(
        'Organisation administrator access required.',
        403,
        'FORBIDDEN',
      );
    const teachers = await rows(
      env.DB.prepare(
        `SELECT u.id,u.name,u.email,m.role,m.joined_at AS joinedAt,
      (SELECT count(*) FROM organisation_classes oc JOIN classes c ON c.id=oc.class_id WHERE oc.organisation_id=m.organisation_id AND c.owner_id=u.id AND c.deleted_at IS NULL) AS classCount
      FROM organisation_members m JOIN user u ON u.id=m.user_id WHERE m.organisation_id=? ORDER BY m.role,u.name,u.email`,
      ).bind(org),
    );
    const classes = await rows(
      env.DB.prepare(
        `SELECT c.id,c.name,c.subject,u.email AS teacherEmail,u.name AS teacherName,c.owner_id AS teacherId,
      (SELECT count(*) FROM class_students s WHERE s.class_id=c.id) AS studentCount
      FROM organisation_classes oc JOIN classes c ON c.id=oc.class_id JOIN user u ON u.id=c.owner_id WHERE oc.organisation_id=? AND c.deleted_at IS NULL ORDER BY c.name`,
      ).bind(org),
    );
    const learners = await rows(
      env.DB.prepare(
        `SELECT l.id,l.display_name AS name FROM learners l WHERE (${knownLearner}) ORDER BY l.display_name,l.id`,
      ).bind(org, org),
    );
    const invites = await rows(
      env.DB.prepare(
        'SELECT id,email,role,expires_at AS expiresAt FROM organisation_invites WHERE organisation_id=? AND accepted_by IS NULL AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC',
      ).bind(org, Date.now()),
    );
    const activity = await rows(
      env.DB.prepare(
        'SELECT a.id,a.action,a.subject,a.created_at AS createdAt,u.email AS actor FROM organisation_audit a JOIN user u ON u.id=a.actor_id WHERE a.organisation_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 50',
      ).bind(org),
    );
    return json({
      organisations,
      organisation: organisations.find((o) => o.id === org),
      branding: await organisationBranding(env, org),
      teachers,
      classes,
      learners,
      invites,
      activity,
    });
  }
  const roster = path.match(
    /^\/api\/admin\/([a-f0-9-]{36})\/classes\/([a-f0-9-]{36})\/roster$/,
  );
  if (request.method === 'GET' && roster) {
    if (
      !(await membership(env, user, roster[1], 'admin')) ||
      !(await orgClass(env, roster[1], roster[2]))
    )
      return fail('Class not found in this organisation.', 404, 'NOT_FOUND');
    return json({
      students: await rows(
        env.DB.prepare(
          'SELECT l.id,l.display_name AS name,l.user_id IS NOT NULL AS connected FROM learners l JOIN class_students s ON s.learner_id=l.id WHERE s.class_id=? ORDER BY l.display_name,l.id',
        ).bind(roster[2]),
      ),
    });
  }
  if (request.method !== 'POST') return fail('Not found.', 404, 'NOT_FOUND');
  if (
    request.headers.get('Origin') !== env.APP_ORIGIN ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  )
    return fail('Invalid origin.', 403, 'INVALID_ORIGIN');
  let input;
  try {
    input = await readJSON(
      request,
      path.endsWith('/branding') ? 1200000 : 8192,
    );
  } catch {
    return fail('Invalid request.', 400, 'INVALID_INPUT');
  }
  if (!(await limitClassAction(env, user.id, 'organisation', 60)))
    return fail(
      'Too many requests. Please try again later.',
      429,
      'RATE_LIMITED',
    );

  if (
    [
      '/api/organisations/invitation/preview',
      '/api/organisations/invitation/accept',
    ].includes(path)
  ) {
    const code =
      typeof input.code === 'string'
        ? input.code.replace(/[\s-]/g, '').toUpperCase()
        : '';
    const invite = await invitation(env, user, code);
    if (!invite)
      return fail(
        'This invitation is unavailable. Sign in with the staff email it was created for, or ask for a new link.',
        400,
        'INVALID_INVITE',
      );
    if (path.endsWith('/preview'))
      return json({
        organisation: invite.organisation_name,
        role: invite.role,
        alreadyJoined: invite.accepted_by === user.id,
      });
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE organisation_invites SET accepted_by=?,accepted_at=? WHERE id=? AND code_hash=? AND email=? COLLATE NOCASE AND expires_at>? AND revoked_at IS NULL AND (accepted_by IS NULL OR accepted_by=?)',
      ).bind(
        user.id,
        now,
        invite.id,
        invite.code_hash,
        normalizeEmail(user.email),
        now,
        user.id,
      ),
      env.DB.prepare(
        `INSERT INTO organisation_members(organisation_id,user_id,role,joined_at)
        SELECT organisation_id,accepted_by,role,? FROM organisation_invites WHERE id=? AND accepted_by=? AND expires_at>? AND revoked_at IS NULL
        ON CONFLICT(organisation_id,user_id) DO UPDATE SET role=CASE WHEN organisation_members.role='admin' THEN 'admin' ELSE excluded.role END`,
      ).bind(now, invite.id, user.id, now),
      env.DB.prepare(
        "UPDATE user SET requestedRole='teacher',updatedAt=? WHERE id=? AND requestedRole='pending' AND EXISTS(SELECT 1 FROM organisation_members m WHERE m.user_id=user.id AND m.organisation_id=? AND m.role='teacher')",
      ).bind(new Date().toISOString(), user.id, invite.organisation_id),
    ]);
    const joined = await membership(env, user, invite.organisation_id);
    if (!joined)
      return fail(
        'This invitation is no longer available.',
        409,
        'INVITE_CHANGED',
      );
    if (!invite.accepted_by)
      await audit(
        env,
        invite.organisation_id,
        user,
        'Invitation accepted',
        invite.role,
      ).run();
    return json({ role: joined.role, organisationId: invite.organisation_id });
  }
  const link = path.match(
    /^\/api\/organisations\/([a-f0-9-]{36})\/classes\/link$/,
  );
  if (link) {
    if (!isTeacher(user) || !(await membership(env, user, link[1])))
      return fail(
        'Join this organisation as a teacher first.',
        403,
        'FORBIDDEN',
      );
    const classroom =
      uuid.test(input.classId || '') &&
      (await env.DB.prepare(
        'SELECT id,name FROM classes WHERE id=? AND owner_id=? AND deleted_at IS NULL',
      )
        .bind(input.classId, user.id)
        .first());
    if (!classroom)
      return fail(
        'Only the class owner can link this class.',
        404,
        'NOT_FOUND',
      );
    const previous = await env.DB.prepare(
      'SELECT organisation_id FROM organisation_classes WHERE class_id=?',
    )
      .bind(classroom.id)
      .first();
    if (previous && previous.organisation_id !== link[1])
      return fail(
        'This class already belongs to another organisation.',
        409,
        'ALREADY_LINKED',
      );
    await env.DB.batch([
      env.DB.prepare(
        'INSERT OR IGNORE INTO organisation_classes(class_id,organisation_id,added_by,added_at) VALUES(?,?,?,?)',
      ).bind(classroom.id, link[1], user.id, Date.now()),
      env.DB.prepare(
        'INSERT OR IGNORE INTO organisation_roster(organisation_id,learner_id) SELECT oc.organisation_id,s.learner_id FROM class_students s JOIN organisation_classes oc ON oc.class_id=s.class_id WHERE s.class_id=? AND oc.organisation_id=?',
      ).bind(classroom.id, link[1]),
    ]);
    const saved = await orgClass(env, link[1], classroom.id);
    if (saved && !previous)
      await audit(env, link[1], user, 'Class linked', classroom.name).run();
    return saved
      ? json({ status: true })
      : fail(
          'This class was linked elsewhere. Refresh and try again.',
          409,
          'ALREADY_LINKED',
        );
  }
  const route = path.match(/^\/api\/admin\/([a-f0-9-]{36})\/(.+)$/);
  if (!route || !(await membership(env, user, route[1], 'admin')))
    return fail(
      'Organisation administrator access required.',
      403,
      'FORBIDDEN',
    );
  const org = route[1],
    action = route[2];
  if (action === 'branding')
    return saveOrganisationBranding(env, org, user, input, { json, fail });
  if (action === 'teachers/invite') {
    const email = normalizeEmail(input.email);
    if (
      email.length > 254 ||
      !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) ||
      (input.role && input.role !== 'teacher')
    )
      return fail('Enter a teacher’s email address.', 400, 'INVALID_INPUT');
    const existing = await env.DB.prepare(
      'SELECT u.id FROM user u JOIN organisation_members m ON m.user_id=u.id WHERE u.email=? COLLATE NOCASE AND m.organisation_id=?',
    )
      .bind(email, org)
      .first();
    if (existing)
      return fail(
        'This account already belongs to your organisation.',
        409,
        'ALREADY_JOINED',
      );
    const code = Array.from(
        crypto.getRandomValues(new Uint8Array(32)),
        (v) => alphabet[v & 31],
      ).join(''),
      id = crypto.randomUUID(),
      now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO organisation_invites(id,organisation_id,email,role,code_hash,created_by,created_at,expires_at) VALUES(?,?,?,'teacher',?,?,?,?)",
      ).bind(
        id,
        org,
        email,
        await digest(code),
        user.id,
        now,
        now + 7 * 86400000,
      ),
      audit(env, org, user, 'Teacher invitation created', email),
    ]);
    return json(
      {
        link: env.APP_ORIGIN + '/account#join=organisation.' + code,
        expiresAt: now + 7 * 86400000,
      },
      201,
    );
  }
  if (action === 'invites/revoke') {
    const changed =
      uuid.test(input.inviteId || '') &&
      (await env.DB.prepare(
        'UPDATE organisation_invites SET revoked_at=? WHERE id=? AND organisation_id=? AND accepted_by IS NULL AND revoked_at IS NULL RETURNING email',
      )
        .bind(Date.now(), input.inviteId, org)
        .first());
    if (!changed) return fail('Invitation not found.', 404, 'NOT_FOUND');
    await audit(env, org, user, 'Invitation revoked', changed.email).run();
    return json({ status: true });
  }
  if (action === 'classes/create') {
    const title = name(input.name),
      subject = typeof input.subject === 'string' ? input.subject.trim() : '';
    if (
      !title ||
      subject.length > 120 ||
      !uuid.test(input.requestId || '') ||
      typeof input.teacherId !== 'string' ||
      input.teacherId.length > 128
    )
      return fail(
        'Choose a teacher from this organisation and enter a class name.',
        400,
        'INVALID_INPUT',
      );
    const teacher = await env.DB.prepare(
      "SELECT u.id FROM user u JOIN organisation_members m ON m.user_id=u.id WHERE u.id=? AND u.requestedRole='teacher' AND u.emailVerified=1 AND m.organisation_id=? AND m.role='teacher'",
    )
      .bind(input.teacherId, org)
      .first();
    if (!teacher)
      return fail('Choose an active teacher.', 400, 'INVALID_INPUT');
    const requestId = 'organisation:' + org + ':' + input.requestId;
    const existing = await env.DB.prepare(
      'SELECT id FROM classes WHERE owner_id=? AND request_id=?',
    )
      .bind(teacher.id, requestId)
      .first();
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO classes(id,owner_id,name,subject,request_id,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(owner_id,request_id) DO NOTHING',
      ).bind(
        crypto.randomUUID(),
        teacher.id,
        title,
        subject,
        requestId,
        Date.now(),
      ),
      env.DB.prepare(
        'INSERT OR IGNORE INTO organisation_classes(class_id,organisation_id,added_by,added_at) SELECT id,?,?,? FROM classes WHERE owner_id=? AND request_id=? AND deleted_at IS NULL',
      ).bind(org, user.id, Date.now(), teacher.id, requestId),
    ]);
    const classroom = await env.DB.prepare(
      'SELECT id,name FROM classes WHERE owner_id=? AND request_id=? AND deleted_at IS NULL',
    )
      .bind(teacher.id, requestId)
      .first();
    if (!classroom)
      return fail('This class is unavailable.', 409, 'CLASS_UNAVAILABLE');
    if (!existing)
      await audit(env, org, user, 'Class created', classroom.name).run();
    return json({ classroom }, 201);
  }
  const classAction = action.match(
    /^classes\/([a-f0-9-]{36})\/(update|enrol|unenrol)$/,
  );
  const classroom = classAction && (await orgClass(env, org, classAction[1]));
  if (!classroom)
    return fail('Class not found in this organisation.', 404, 'NOT_FOUND');
  if (classAction[2] === 'update') {
    const title = name(input.name),
      subject = typeof input.subject === 'string' ? input.subject.trim() : '';
    if (!title || subject.length > 120)
      return fail(
        'Enter a class name and subject of up to 120 characters.',
        400,
        'INVALID_INPUT',
      );
    await env.DB.batch([
      env.DB.prepare('UPDATE classes SET name=?,subject=? WHERE id=?').bind(
        title,
        subject,
        classroom.id,
      ),
      audit(env, org, user, 'Class details updated', title),
    ]);
    return json({ status: true });
  }
  if (classAction[2] === 'enrol') {
    let learner;
    if (input.learnerId) {
      if (!learnerId(input.learnerId))
        return fail(
          'Choose a student from this organisation.',
          400,
          'INVALID_INPUT',
        );
      learner = await env.DB.prepare(
        `SELECT l.id FROM learners l WHERE l.id=? AND (${knownLearner})`,
      )
        .bind(input.learnerId, org, org)
        .first();
      if (!learner)
        return fail(
          'Student not found in this organisation.',
          404,
          'NOT_FOUND',
        );
    } else {
      if (!name(input.name) || !uuid.test(input.requestId || ''))
        return fail('Enter the student’s name.', 400, 'INVALID_INPUT');
      const existing = await env.DB.prepare(
        'SELECT id FROM learners WHERE id=?',
      )
        .bind(input.requestId)
        .first();
      if (
        existing &&
        !(await env.DB.prepare(
          'SELECT learner_id FROM class_students WHERE class_id=? AND learner_id=?',
        )
          .bind(classroom.id, existing.id)
          .first())
      )
        return fail('Please refresh and try again.', 409, 'REQUEST_CONFLICT');
      learner = { id: input.requestId };
      await env.DB.batch([
        env.DB.prepare(
          'INSERT OR IGNORE INTO learners(id,display_name,created_at) VALUES(?,?,?)',
        ).bind(learner.id, input.name.trim(), Date.now()),
        rememberLearner(env, org, learner.id),
        env.DB.prepare(
          'INSERT OR IGNORE INTO class_students(class_id,learner_id,joined_at) VALUES(?,?,?)',
        ).bind(classroom.id, learner.id, Date.now()),
        audit(env, org, user, 'Student enrolled', classroom.name),
      ]);
      return json({ status: true });
    }
    await env.DB.batch([
      rememberLearner(env, org, learner.id),
      env.DB.prepare(
        'INSERT OR IGNORE INTO class_students(class_id,learner_id,joined_at) VALUES(?,?,?)',
      ).bind(classroom.id, learner.id, Date.now()),
      audit(env, org, user, 'Student enrolled', classroom.name),
    ]);
    return json({ status: true });
  }
  const student =
    learnerId(input.learnerId) &&
    (await env.DB.prepare(
      'SELECT learner_id FROM class_students WHERE class_id=? AND learner_id=?',
    )
      .bind(classroom.id, input.learnerId)
      .first());
  if (!student)
    return fail('Student not found in this class.', 404, 'NOT_FOUND');
  await env.DB.batch([
    rememberLearner(env, org, input.learnerId),
    env.DB.prepare(
      'DELETE FROM learning_invites WHERE class_id=? AND learner_id=?',
    ).bind(classroom.id, input.learnerId),
    env.DB.prepare(
      'DELETE FROM class_students WHERE class_id=? AND learner_id=?',
    ).bind(classroom.id, input.learnerId),
    audit(env, org, user, 'Student removed from class', classroom.name),
  ]);
  return json({ status: true });
}
