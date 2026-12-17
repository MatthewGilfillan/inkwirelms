import { resourceAccess } from './course-resources.mjs';

export const MAX_CLASS_FILE_BYTES = 200 * 1024 * 1024;

export function classFileDownloadURL(classId, id) {
  return `/api/class-files/classes/${classId}/${id}/download`;
}

function publicTranscript(classId, row) {
  return row
    ? {
        filename: row.filename,
        downloadURL: classFileDownloadURL(classId, row.id),
      }
    : null;
}

export async function findClassTranscript(env, classId, lessonId) {
  const row = await env.DB.prepare(
    'SELECT id,filename FROM class_files WHERE class_id=? AND transcript_lesson_id=? AND ready=1',
  )
    .bind(classId, lessonId)
    .first();
  return publicTranscript(classId, row);
}

export async function saveClassTranscript(
  env,
  user,
  { classId, lessonId, courseRevision, filename, bytes, meeting },
) {
  const existing = await findClassTranscript(env, classId, lessonId);
  if (existing) return existing;
  if (!env.WORKSHEETS)
    throw Object.assign(Error('File storage is unavailable.'), { status: 503 });

  const id = crypto.randomUUID();
  const storageKey = `class-files/${classId}/${id}`;
  const mime = filename.toLowerCase().endsWith('.vtt')
    ? 'text/vtt'
    : 'text/plain';
  await env.WORKSHEETS.put(storageKey, bytes, {
    httpMetadata: { contentType: mime },
  });

  const meetingGuard = meeting
    ? `AND EXISTS (
    SELECT 1 FROM zoom_lessons z JOIN zoom_connections connection ON connection.user_id=z.connection_user_id
    WHERE z.class_id=c.id AND z.lesson_id=? AND z.meeting_uuid=? AND z.revision=?
      AND z.meeting_state='ended' AND connection.zoom_user_id=? AND connection.account_id=?
  )`
    : '';
  const meetingParams = meeting
    ? [
        lessonId,
        meeting.meeting_uuid,
        meeting.revision,
        meeting.zoom_user_id,
        meeting.account_id,
      ]
    : [];
  const discard = () => env.WORKSHEETS.delete(storageKey).catch(() => {});
  let row;
  try {
    row = await env.DB.prepare(
      `INSERT INTO class_files
      (id,class_id,filename,kind,mime,bytes,storage_key,created_by,created_at,transcript_lesson_id,ready)
      SELECT ?,c.id,?,'resource',?,?,?,?,?,?,1 FROM classes c JOIN course_overviews o ON o.class_id=c.id
      WHERE c.id=? AND c.deleted_at IS NULL AND o.revision=?
        AND (c.owner_id=? OR EXISTS (SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))
        AND COALESCE((SELECT SUM(bytes) FROM class_files WHERE class_id=c.id),0)+?<=?
        ${meetingGuard}
      ON CONFLICT(class_id,transcript_lesson_id) WHERE transcript_lesson_id IS NOT NULL DO NOTHING
      RETURNING id,filename`,
    )
      .bind(
        id,
        filename,
        mime,
        bytes.byteLength,
        storageKey,
        user.id,
        Date.now(),
        lessonId,
        classId,
        courseRevision,
        user.id,
        user.id,
        bytes.byteLength,
        MAX_CLASS_FILE_BYTES,
        ...meetingParams,
      )
      .first();
  } catch (error) {
    // A database timeout can arrive after the insert commits. Keep bytes until
    // it is clear that no file points to them.
    try {
      if (
        !(await env.DB.prepare('SELECT id FROM class_files WHERE id=?')
          .bind(id)
          .first())
      )
        await discard();
    } catch {
      /* intentionally ignored */
    }
    throw error;
  }
  if (row) return publicTranscript(classId, row);
  await discard();
  const classroom = await resourceAccess(env, user, classId);
  if (!classroom || classroom.revision !== courseRevision) {
    throw Object.assign(
      Error('Class access or the course plan changed. Reopen the lesson.'),
      { status: 409 },
    );
  }
  const concurrent = await findClassTranscript(env, classId, lessonId);
  if (concurrent) return concurrent;
  const { used } = await env.DB.prepare(
    'SELECT COALESCE(SUM(bytes),0) AS used FROM class_files WHERE class_id=?',
  )
    .bind(classId)
    .first();
  if (used + bytes.byteLength > MAX_CLASS_FILE_BYTES) {
    throw Object.assign(
      Error('Class files are full. Remove an unused file and try again.'),
      { status: 409 },
    );
  }
  throw Object.assign(
    Error('The Zoom session changed. Reopen the lesson and try again.'),
    { status: 409 },
  );
}
