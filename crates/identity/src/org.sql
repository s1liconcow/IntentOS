-- org cell. `principal` is spec section 5.1, unchanged. `session` leaves out the device, passkey
-- and proof columns, because this slice has a stand-in for sign-in. `policy_version` is new.
CREATE TABLE principal (
  principal_id TEXT PRIMARY KEY,             -- person_..., device_..., service_..., agent_...
  kind         TEXT NOT NULL CHECK (kind IN ('person','device','service','agent')),
  name         TEXT NOT NULL,
  owner_id     TEXT REFERENCES principal (principal_id),
  state        TEXT NOT NULL CHECK (state IN ('pending','active','suspended','ended')),
  attrs        TEXT NOT NULL CHECK (json_valid(attrs)),   -- cost center, org path, manager
  CHECK (kind = 'person' OR owner_id IS NOT NULL)
) STRICT, WITHOUT ROWID;

CREATE TABLE session (
  session_id  TEXT PRIMARY KEY,
  person_id   TEXT    NOT NULL REFERENCES principal (principal_id),
  public_key  TEXT    NOT NULL,              -- P-256, uncompressed point, hex
  place       TEXT    NOT NULL CHECK (place IN ('office','abroad','datacenter')),  -- moving starts a new session
  verified_at INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  ended_at    INTEGER,
  CHECK (expires_at > verified_at AND expires_at <= verified_at + 12 * 3600 * 1000000)
) STRICT, WITHOUT ROWID;

CREATE TABLE policy_version (
  version INTEGER PRIMARY KEY,
  schema  TEXT NOT NULL,
  live    TEXT NOT NULL
) STRICT;

CREATE TABLE org_group (
  group_id    TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL,
  mail_blocked INTEGER NOT NULL CHECK (mail_blocked IN (0, 1)),
  office_only  INTEGER NOT NULL CHECK (office_only IN (0, 1))
) STRICT, WITHOUT ROWID;

CREATE TABLE group_member (
  group_id  TEXT NOT NULL REFERENCES org_group (group_id),
  person_id TEXT NOT NULL REFERENCES principal (principal_id),
  PRIMARY KEY (group_id, person_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE directory_audit (
  ordinal INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  object_id TEXT NOT NULL,
  person_id TEXT,
  recorded_at INTEGER NOT NULL
) STRICT;
