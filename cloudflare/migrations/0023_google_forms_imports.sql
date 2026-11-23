-- Short-lived, one-use handoff from the Mac app to the system browser.
-- Google access tokens are never stored here.
CREATE TABLE google_forms_imports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  ticket_hash TEXT NOT NULL UNIQUE,
  form_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('pending','reading','ready')),
  result_json TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX google_forms_imports_expiry ON google_forms_imports(expires_at);
CREATE INDEX google_forms_imports_user ON google_forms_imports(user_id);
