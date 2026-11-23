-- Keep the original item count for old attempts and store the scored denominator separately.
ALTER TABLE quiz_attempts ADD COLUMN graded_total INTEGER
  CHECK(graded_total IS NULL OR (graded_total >= 0 AND graded_total <= total));
-- Revealed poll indexes; changing visibility must not change the assigned question revision.
ALTER TABLE lesson_quizzes ADD COLUMN poll_results_visible TEXT NOT NULL DEFAULT '[]'
  CHECK(json_valid(poll_results_visible) AND json_type(poll_results_visible) = 'array');
