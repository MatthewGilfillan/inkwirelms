CREATE TABLE organisation_branding (
  organisation_id TEXT PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  display_name TEXT NOT NULL DEFAULT '' CHECK(length(display_name)<=100),
  primary_colour TEXT NOT NULL DEFAULT '#246B56',
  accent_colour TEXT NOT NULL DEFAULT '#C7A34D',
  default_mode TEXT NOT NULL DEFAULT 'light' CHECK(default_mode IN ('light','dark')),
  logo BLOB,
  icon BLOB,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER,
  updated_by TEXT REFERENCES user(id)
);
