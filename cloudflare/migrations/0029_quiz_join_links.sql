-- A code locates an assigned quiz; it never grants class membership.
CREATE TABLE quiz_join_links (
  class_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE CHECK(length(code)=8),
  quiz_revision INTEGER NOT NULL CHECK(quiz_revision>0),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(class_id,lesson_id),
  FOREIGN KEY(class_id,lesson_id) REFERENCES lesson_quizzes(class_id,lesson_id) ON DELETE CASCADE
);
