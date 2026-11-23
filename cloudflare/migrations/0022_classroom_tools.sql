CREATE TABLE classroom_tools (
 class_id TEXT PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
 state_json TEXT NOT NULL DEFAULT '{}',
 revision INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL
);
CREATE TABLE small_whiteboard_sessions (
 id TEXT PRIMARY KEY,
 class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 lesson_id TEXT,
 section_id TEXT NOT NULL,
 section_title TEXT NOT NULL,
 title TEXT NOT NULL,
 prompt TEXT NOT NULL DEFAULT '',
 background TEXT NOT NULL DEFAULT '',
 phase TEXT NOT NULL CHECK(phase IN ('preparing','open','collected')),
 created_by TEXT NOT NULL REFERENCES user(id),
 created_at INTEGER NOT NULL,
 collected_at INTEGER
);
CREATE INDEX small_whiteboard_class ON small_whiteboard_sessions(class_id,created_at);
CREATE TABLE small_whiteboard_responses (
 session_id TEXT NOT NULL REFERENCES small_whiteboard_sessions(id) ON DELETE CASCADE,
 learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
 marks_json TEXT NOT NULL DEFAULT '[]',
 revision INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(session_id,learner_id)
);
