-- Adult-managed student logins have an internal, non-deliverable identifier.
-- emailVerified stays false: managedStudent is a separate authorization source.
ALTER TABLE user ADD COLUMN managedStudent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user ADD COLUMN username TEXT;
ALTER TABLE user ADD COLUMN displayUsername TEXT;
CREATE UNIQUE INDEX user_username_unique ON user(username COLLATE NOCASE) WHERE username IS NOT NULL;
CREATE TABLE family_account_actions (
  id TEXT PRIMARY KEY,
  parent_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK(action IN ('create','reset')),
  created_at INTEGER NOT NULL,
  UNIQUE(parent_id,id)
);
CREATE INDEX family_account_actions_parent ON family_account_actions(parent_id,created_at);
