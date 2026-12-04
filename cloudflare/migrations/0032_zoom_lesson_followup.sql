-- Only files fetched from a verified Zoom occurrence can be reused by its recap job.
ALTER TABLE class_files ADD COLUMN zoom_occurrence_uuid TEXT;

-- A recurring lesson can need a check before Zoom has supplied an occurrence UUID.
CREATE TABLE zoom_occurrence_checks (
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL,
  schedule_key TEXT NOT NULL,
  next_check_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (class_id, lesson_id)
);

-- Give recent, incomplete jobs from the previous worker one fresh retry budget.
-- Previously published recaps and files keep their contents and identities.
UPDATE zoom_recap_jobs AS j SET status='pending', attempts=0, available_at=0, lease_until=0
WHERE status IN ('done','failed') AND lease_until<=unixepoch()*1000 AND EXISTS (
  SELECT 1 FROM zoom_lessons z JOIN classes c ON c.id=z.class_id AND c.deleted_at IS NULL
  JOIN course_overviews o ON o.class_id=c.id, json_each(o.content,'$.lessons') entry
  WHERE z.class_id=j.class_id AND z.lesson_id=j.lesson_id AND z.meeting_uuid=j.meeting_uuid
    AND z.auto_recap=1 AND z.meeting_state='ended'
    AND (c.owner_id=z.connection_user_id OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=z.connection_user_id))
    AND coalesce(nullif(json_extract(entry.value,'$.id'),''),'legacy-'||(cast(entry.key AS integer)+1))=z.lesson_id
    AND coalesce(json_extract(entry.value,'$.status'),'')<>'cancelled'
    AND json_extract(entry.value,'$.date') BETWEEN date('now','-14 days') AND date('now','+1 day')
    AND (z.recap_status<>'ready' OR NOT EXISTS(SELECT 1 FROM class_files f WHERE f.class_id=z.class_id AND f.transcript_lesson_id=z.lesson_id AND f.ready=1))
);
