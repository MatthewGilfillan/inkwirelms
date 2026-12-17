// Class-scope checks shared by the handlers. Each returns a row or null and
// never a response: the caller keeps its own status code (404 or 403) and message.
// All three exclude soft-deleted classes.
export const teacherOfClass = (env, user, classId) =>
  env.DB.prepare(
    `SELECT c.id FROM classes c WHERE c.id=? AND c.deleted_at IS NULL AND (c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))`,
  )
    .bind(classId, user.id, user.id)
    .first();
// An enrolled student or a linked parent of an enrolled student, whatever the account role.
export const memberOfClass = (env, user, classId) =>
  env.DB.prepare(
    `SELECT c.id FROM classes c WHERE c.id=? AND c.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND
    (l.user_id=? OR EXISTS(SELECT 1 FROM learner_parents p WHERE p.learner_id=l.id AND p.parent_id=?)))`,
  )
    .bind(classId, user.id, user.id)
    .first();
export const parentOfLearnerInClass = (env, user, classId, learnerId) =>
  env.DB.prepare(
    `SELECT l.id,l.display_name AS name FROM learners l JOIN class_students s ON s.learner_id=l.id JOIN learner_parents p ON p.learner_id=l.id JOIN classes c ON c.id=s.class_id
  WHERE s.class_id=? AND l.id=? AND p.parent_id=? AND c.deleted_at IS NULL`,
  )
    .bind(classId, learnerId, user.id)
    .first();
export const sameOriginWrite = (request, env) =>
  request.headers.get('Origin') === env.APP_ORIGIN &&
  request.headers.get('Sec-Fetch-Site') !== 'cross-site';
