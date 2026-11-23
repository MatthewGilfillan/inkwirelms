ALTER TABLE class_files ADD COLUMN transcript_lesson_id TEXT
  CHECK (transcript_lesson_id IS NULL OR
    (student_download = 0 AND ai_enabled = 0 AND provider_file_id IS NULL));

CREATE UNIQUE INDEX class_files_lesson_transcript
  ON class_files(class_id, transcript_lesson_id)
  WHERE transcript_lesson_id IS NOT NULL;

CREATE TABLE class_file_folders (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  UNIQUE(class_id, name_key)
);

ALTER TABLE class_files ADD COLUMN folder_id TEXT REFERENCES class_file_folders(id) ON DELETE SET NULL
  CHECK (folder_id IS NULL OR transcript_lesson_id IS NULL);
