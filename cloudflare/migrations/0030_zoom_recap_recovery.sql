ALTER TABLE zoom_connections ADD COLUMN reconnect_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE zoom_lessons ADD COLUMN recap_learning_goals TEXT NOT NULL DEFAULT '';

INSERT INTO zoom_recap_jobs (class_id, lesson_id, meeting_uuid, available_at)
SELECT class_id, lesson_id, meeting_uuid, 0
FROM zoom_lessons
WHERE connection_user_id IN (SELECT user_id FROM zoom_connections)
  AND auto_recap = 1 AND meeting_state = 'ended'
  AND meeting_uuid <> '' AND recap_status <> 'ready'
ON CONFLICT (class_id, lesson_id, meeting_uuid) DO UPDATE
SET status = 'pending', attempts = 0, available_at = 0, lease_until = 0
WHERE zoom_recap_jobs.status IN ('failed', 'done');
