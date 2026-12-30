-- Tables every cell has: spec section 4.1, unchanged.
CREATE TABLE cell_meta (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  cell_id       TEXT    NOT NULL,            -- 'books/us'
  projector     TEXT    NOT NULL,            -- digest of the code that built these tables
  epoch         INTEGER NOT NULL,
  last_slot     INTEGER NOT NULL,
  last_ordinal  INTEGER NOT NULL,
  chain         BLOB    NOT NULL CHECK (length(chain) = 32),
  trimmed_to    INTEGER NOT NULL DEFAULT 0   -- events up to here live only in segments
) STRICT;

CREATE TABLE event (                         -- a recent window; segments hold the rest
  ordinal        INTEGER PRIMARY KEY,        -- 1, 2, 3 ... with no gaps
  slot           INTEGER NOT NULL,
  event_id       TEXT    NOT NULL UNIQUE,
  type           TEXT    NOT NULL,           -- 'books.bill_matched'
  type_version   INTEGER NOT NULL,
  object_id      TEXT    NOT NULL,
  actor          TEXT    NOT NULL,
  on_behalf_of   TEXT,                       -- the person, when an agent acts
  command_id     TEXT    NOT NULL,
  caused_by      TEXT,
  recorded_at    INTEGER NOT NULL,           -- microseconds; never goes backwards
  effective_at   INTEGER NOT NULL,           -- when it became true in the business
  policy_version INTEGER NOT NULL,
  label          TEXT    NOT NULL CHECK (label IN ('public','internal','confidential','restricted')),
  payload_mac    BLOB    NOT NULL CHECK (length(payload_mac) = 32),
  salt           BLOB,
  payload        TEXT    CHECK (payload IS NULL OR json_valid(payload)),
  CHECK ((salt IS NULL) = (payload IS NULL)) -- deleted together
) STRICT;
CREATE INDEX event_by_object ON event (object_id, ordinal);

CREATE TABLE event_subject (                 -- people an event is about, for erasure
  subject_id TEXT    NOT NULL,
  ordinal    INTEGER NOT NULL,
  PRIMARY KEY (subject_id, ordinal)
) STRICT, WITHOUT ROWID;

CREATE TABLE command (                       -- makes retries safe; kept 30 days
  command_id    TEXT PRIMARY KEY,
  slot          INTEGER NOT NULL,
  first_ordinal INTEGER NOT NULL,
  last_ordinal  INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE inbox (                         -- how far we've read other cells
  source_cell  TEXT PRIMARY KEY,
  next_ordinal INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE object (                        -- the only shape every app shares
  object_id  TEXT PRIMARY KEY,
  kind       TEXT    NOT NULL,
  owner_id   TEXT    NOT NULL,
  label      TEXT    NOT NULL CHECK (label IN ('public','internal','confidential','restricted')),
  version    INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT, WITHOUT ROWID;

CREATE TRIGGER event_is_immutable BEFORE UPDATE ON event
WHEN NOT (NEW.payload IS NULL AND NEW.salt IS NULL
      AND (NEW.ordinal, NEW.slot, NEW.event_id, NEW.type, NEW.type_version, NEW.object_id, NEW.actor,
           NEW.command_id, NEW.recorded_at, NEW.effective_at, NEW.policy_version, NEW.label, NEW.payload_mac)
       IS (OLD.ordinal, OLD.slot, OLD.event_id, OLD.type, OLD.type_version, OLD.object_id, OLD.actor,
           OLD.command_id, OLD.recorded_at, OLD.effective_at, OLD.policy_version, OLD.label, OLD.payload_mac)
      AND NEW.on_behalf_of IS OLD.on_behalf_of AND NEW.caused_by IS OLD.caused_by)
BEGIN SELECT RAISE(ABORT, 'events are immutable; only a payload can be cleared'); END;

CREATE TRIGGER event_is_append_only BEFORE DELETE ON event
WHEN OLD.ordinal > (SELECT trimmed_to FROM cell_meta)
BEGIN SELECT RAISE(ABORT, 'event is not in a segment yet'); END;
