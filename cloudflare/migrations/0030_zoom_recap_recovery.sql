-- LMS cutover adds the columns without replaying previous meeting jobs.
ALTER TABLE zoom_connections ADD COLUMN reconnect_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE zoom_lessons ADD COLUMN recap_learning_goals TEXT NOT NULL DEFAULT '';
