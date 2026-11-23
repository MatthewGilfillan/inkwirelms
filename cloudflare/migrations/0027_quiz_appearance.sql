-- Quiz presentation is saved independently of the answer key and workspace theme.
ALTER TABLE lesson_quizzes ADD COLUMN appearance TEXT NOT NULL DEFAULT '{"palette":"class","mode":"light"}';
