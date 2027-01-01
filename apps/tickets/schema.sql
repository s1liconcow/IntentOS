-- What the platform knows about an app it can't see into.
CREATE TABLE disk (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  volume TEXT    NOT NULL,                    -- which volume in object storage is the app's disk
  bytes  INTEGER NOT NULL,
  sha256 TEXT    NOT NULL                     -- of the image it was made from
) STRICT;

CREATE TABLE item (
  item_id TEXT PRIMARY KEY,                   -- tkt_ and the app's own ID
  by_id   TEXT NOT NULL,                      -- the person it belongs to
  made_by TEXT NOT NULL,                      -- the person or agent who sent the command
  attrs   TEXT NOT NULL CHECK (json_valid(attrs))
) STRICT, WITHOUT ROWID;

-- One row for each request that changes something. It's written before the app sees the request.
CREATE TABLE job (
  command_id TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  item_id    TEXT,                            -- null until a new item has its ID
  actor      TEXT NOT NULL,
  by_id      TEXT NOT NULL,                   -- the person it's for: the actor, or the agent's person
  keeps      TEXT NOT NULL CHECK (json_valid(keeps)),  -- what's true of the item if the app says yes
  state      TEXT NOT NULL CHECK (state IN ('sent','done','failed','unknown')),
  outcome    TEXT CHECK (outcome IS NULL OR json_valid(outcome)),
  CHECK ((state = 'sent') = (outcome IS NULL))
) STRICT, WITHOUT ROWID;
