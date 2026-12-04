import {lessonEnd} from '../dist/lesson-feedback-model.mjs';
import {zoomConfigured} from './zoom-connection.mjs';
import {recoverTranscriptOccurrence} from './zoom-transcript-recovery.mjs';

const minute = 60000;
const day = 24 * 60 * minute;
const lookback = 14 * day;
const utcDay = time => new Date(time).toISOString().slice(0, 10);

// Timetable dates are local calendar dates. SQL narrows the search, then the
// same timezone-aware clock the timeline uses decides when a lesson is due.
const candidatesSQL = `WITH monitored AS (
  SELECT class_id FROM zoom_weekly_meetings WHERE auto_recap=1
  UNION SELECT class_id FROM zoom_lessons WHERE auto_recap=1 AND meeting_state IN ('scheduled','live')
), planned AS (
  SELECT o.class_id,o.content,o.revision,entry.value AS lesson,
    coalesce(nullif(json_extract(entry.value,'$.id'),''),'legacy-'||(cast(entry.key AS integer)+1)) AS lesson_id,
    json_extract(entry.value,'$.date') AS lesson_date
  FROM monitored m JOIN course_overviews o ON o.class_id=m.class_id, json_each(o.content,'$.lessons') entry
  WHERE json_extract(entry.value,'$.date') BETWEEN ? AND ?
    AND coalesce(json_extract(entry.value,'$.status'),'')<>'cancelled'
), eligible AS (
  SELECT p.*,c.owner_id,coalesce(z.connection_user_id,w.connection_user_id) AS host,
    coalesce(z.updated_at,w.updated_at) AS linked_at,
    coalesce(z.meeting_id,w.meeting_id) AS meeting_id,coalesce(z.revision,w.revision) AS link_revision,
    printf('%d:%d:%s:%s',p.revision,coalesce(z.revision,w.revision),coalesce(z.meeting_id,w.meeting_id),coalesce(z.connection_user_id,w.connection_user_id)) AS schedule_key
  FROM planned p JOIN classes c ON c.id=p.class_id AND c.deleted_at IS NULL
  LEFT JOIN zoom_lessons z ON z.class_id=p.class_id AND z.lesson_id=p.lesson_id
  LEFT JOIN zoom_weekly_meetings w ON w.class_id=p.class_id AND w.weekday=cast(strftime('%w',p.lesson_date) AS integer)
  WHERE (z.class_id IS NULL AND w.auto_recap=1)
    OR (z.auto_recap=1 AND z.meeting_uuid<>'' AND z.meeting_state IN ('scheduled','live'))
)
SELECT e.* FROM eligible e
JOIN zoom_connections c ON c.user_id=e.host AND c.reconnect_required=0
LEFT JOIN zoom_occurrence_checks k ON k.class_id=e.class_id AND k.lesson_id=e.lesson_id
WHERE (e.owner_id=e.host OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=e.class_id AND t.user_id=e.host))
  AND (k.schedule_key IS NULL OR k.schedule_key<>e.schedule_key OR (k.attempts<12 AND k.next_check_at<=?))
ORDER BY coalesce(k.next_check_at,0),e.lesson_date,e.class_id,e.lesson_id LIMIT 12`;

async function reserveCheck(env, row, nextAt, due, now) {
  return env.DB.prepare(`INSERT INTO zoom_occurrence_checks(class_id,lesson_id,schedule_key,next_check_at,attempts)
    VALUES(?,?,?,?,?) ON CONFLICT(class_id,lesson_id) DO UPDATE SET schedule_key=excluded.schedule_key,next_check_at=excluded.next_check_at,
    attempts=CASE WHEN schedule_key=excluded.schedule_key THEN attempts+excluded.attempts ELSE excluded.attempts END
    WHERE schedule_key<>excluded.schedule_key OR (next_check_at<=? AND attempts<12) RETURNING attempts`)
    .bind(row.class_id,row.lesson_id,row.schedule_key,nextAt,Number(due),now).first();
}

export async function checkScheduledZoomLessons(env) {
  if (!zoomConfigured(env)) return;
  const now = Date.now();
  await env.DB.prepare('DELETE FROM zoom_occurrence_checks WHERE next_check_at<?').bind(now-lookback-day).run();
  // Covers a Worker interruption between marking the occurrence ended and queuing the job.
  await env.DB.prepare(`INSERT OR IGNORE INTO zoom_recap_jobs(class_id,lesson_id,meeting_uuid,available_at)
    SELECT z.class_id,z.lesson_id,z.meeting_uuid,? FROM zoom_lessons z JOIN classes c ON c.id=z.class_id AND c.deleted_at IS NULL
    JOIN zoom_connections host ON host.user_id=z.connection_user_id AND host.reconnect_required=0
    WHERE z.auto_recap=1 AND z.meeting_state='ended' AND z.meeting_uuid<>''
      AND (z.recap_status<>'ready' OR (z.auto_quiz=1 AND z.quiz_status='waiting')
           OR NOT EXISTS(SELECT 1 FROM class_files f WHERE f.class_id=z.class_id AND f.transcript_lesson_id=z.lesson_id AND f.ready=1))
      AND (c.owner_id=z.connection_user_id OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=z.connection_user_id))
      AND EXISTS(SELECT 1 FROM course_overviews o,json_each(o.content,'$.lessons') entry WHERE o.class_id=z.class_id
        AND coalesce(nullif(json_extract(entry.value,'$.id'),''),'legacy-'||(cast(entry.key AS integer)+1))=z.lesson_id
        AND coalesce(json_extract(entry.value,'$.status'),'')<>'cancelled' AND json_extract(entry.value,'$.date') BETWEEN ? AND ?)
      AND NOT EXISTS(SELECT 1 FROM zoom_recap_jobs j WHERE j.class_id=z.class_id AND j.lesson_id=z.lesson_id AND j.meeting_uuid=z.meeting_uuid)
    LIMIT 12`).bind(now,utcDay(now-lookback),utcDay(now+day)).run();

  const rows = (await env.DB.prepare(candidatesSQL).bind(utcDay(now-lookback-day),utcDay(now+day),now).all()).results;
  for (const row of rows) {
    const course = JSON.parse(row.content), lesson = JSON.parse(row.lesson);
    let end;
    try { end = lessonEnd(course, lesson); } catch { /* An invalid timetable needs a teacher edit. */ }
    if (!Number.isFinite(end) || end < now-lookback || row.linked_at > end) {
      await reserveCheck(env,row,now+lookback,false,now);
      continue;
    }
    const firstCheck = end+5*minute;
    if (firstCheck > now) {
      await reserveCheck(env,row,firstCheck,false,now);
      continue;
    }
    const lease = now+5*minute;
    const claim = await reserveCheck(env,row,lease,true,now);
    if (!claim) continue;
    try {
      const current = await env.DB.prepare('SELECT * FROM zoom_lessons WHERE class_id=? AND lesson_id=?').bind(row.class_id,row.lesson_id).first();
      if (current && (!current.auto_recap || current.connection_user_id!==row.host)) continue;
      const meeting = await recoverTranscriptOccurrence(env,row.class_id,row.lesson_id,course,lesson,current,row.revision,row);
      await env.DB.prepare('INSERT OR IGNORE INTO zoom_recap_jobs(class_id,lesson_id,meeting_uuid,available_at) VALUES(?,?,?,?)')
        .bind(row.class_id,row.lesson_id,meeting.meeting_uuid,now).run();
    } catch (error) {
      const delay = Math.min(6*60,5*2**(claim.attempts-1))*minute;
      await env.DB.prepare('UPDATE zoom_occurrence_checks SET next_check_at=? WHERE class_id=? AND lesson_id=? AND schedule_key=? AND next_check_at=?')
        .bind(now+delay,row.class_id,row.lesson_id,row.schedule_key,lease).run();
      console.warn('zoom_lesson_followup_pending',{classId:row.class_id,lessonId:row.lesson_id,attempt:claim.attempts,zoomStatus:error.zoomStatus||null});
    }
    // One historical lookup per tick leaves Zoom capacity for incoming webhooks and teachers.
    break;
  }
}
