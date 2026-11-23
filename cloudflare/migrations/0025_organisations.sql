-- Administrative access is explicitly granted per organisation, never by email domain.
CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  created_at INTEGER NOT NULL
);
CREATE TABLE organisation_members (
  organisation_id TEXT NOT NULL REFERENCES organisations(id),
  user_id TEXT NOT NULL REFERENCES user(id),
  role TEXT NOT NULL CHECK(role IN ('admin','teacher')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(organisation_id,user_id)
);
CREATE INDEX organisation_members_user ON organisation_members(user_id);
CREATE TABLE organisation_classes (
  class_id TEXT PRIMARY KEY REFERENCES classes(id),
  organisation_id TEXT NOT NULL REFERENCES organisations(id),
  added_by TEXT NOT NULL REFERENCES user(id),
  added_at INTEGER NOT NULL
);
CREATE INDEX organisation_classes_org ON organisation_classes(organisation_id);
CREATE TABLE organisation_roster (
  organisation_id TEXT NOT NULL REFERENCES organisations(id),
  learner_id TEXT NOT NULL REFERENCES learners(id),
  PRIMARY KEY(organisation_id,learner_id)
);
CREATE TABLE organisation_invites (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','teacher')),
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT REFERENCES user(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_by TEXT REFERENCES user(id),
  accepted_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX organisation_invites_org ON organisation_invites(organisation_id);
CREATE TABLE organisation_audit (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL REFERENCES organisations(id),
  actor_id TEXT NOT NULL REFERENCES user(id),
  action TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX organisation_audit_org ON organisation_audit(organisation_id,created_at);
