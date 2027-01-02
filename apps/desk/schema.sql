-- desk cell: thin apps, the records people keep in them, project budgets, chat and artifacts.
CREATE TABLE app (
  app_id        TEXT PRIMARY KEY REFERENCES object (object_id),
  owner         TEXT    NOT NULL,            -- the person it was made for
  drafted_by    TEXT    NOT NULL,            -- a person or an agent
  draft_version INTEGER NOT NULL CHECK (draft_version > 0),
  draft         TEXT    NOT NULL CHECK (json_valid(draft)),
  live_version  INTEGER CHECK (live_version <= draft_version),
  live          TEXT    CHECK (live IS NULL OR json_valid(live)),
  published_by  TEXT    CHECK (published_by <> owner),
  CHECK ((live IS NULL) = (live_version IS NULL) AND (live IS NULL) = (published_by IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE record (
  record_id   TEXT PRIMARY KEY REFERENCES object (object_id),
  app_id      TEXT    NOT NULL REFERENCES app (app_id),
  kind        TEXT    NOT NULL,
  title       TEXT    NOT NULL,
  owner       TEXT    NOT NULL,              -- always a person
  cost_center TEXT    NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount >= 0),  -- minor units; 0 when the kind has no amount
  stage       TEXT    NOT NULL,
  fields      TEXT    NOT NULL CHECK (json_valid(fields)),
  approved_by TEXT    CHECK (approved_by <> owner),  -- a person, or 'policy' when a rule did it
  made_by     TEXT    NOT NULL,              -- the person or agent that wrote it
  revision    INTEGER NOT NULL DEFAULT 1
) STRICT, WITHOUT ROWID;
CREATE INDEX record_by_app ON record (app_id, stage);

CREATE TABLE project (                       -- what budgets belong to
  project_id  TEXT PRIMARY KEY REFERENCES object (object_id),
  name        TEXT    NOT NULL,
  cost_center TEXT    NOT NULL,
  app_id      TEXT    UNIQUE,                -- the app whose records it pays for
  earns       INTEGER NOT NULL CHECK (earns IN (0, 1)),  -- its records bring money in, so they draw on nothing
  cap         INTEGER NOT NULL CHECK (cap >= 0)  -- its whole budget, in millionths of a dollar
) STRICT, WITHOUT ROWID;

CREATE TABLE price (                         -- what work costs
  resource TEXT PRIMARY KEY CHECK (resource IN ('tokens','memory','compute','storage')),
  micros   INTEGER NOT NULL CHECK (micros > 0)  -- for one token, MB-hour, core-second or MB kept for a month
) STRICT, WITHOUT ROWID;

CREATE TABLE meter (                         -- where a project's budget went
  project_id TEXT    NOT NULL REFERENCES project (project_id),
  resource   TEXT    NOT NULL CHECK (resource IN ('approved','tokens','memory','compute','storage')),
  used       INTEGER NOT NULL CHECK (used >= 0),  -- cents, tokens, MB-hours, core-seconds, MB-months
  cost       INTEGER NOT NULL CHECK (cost >= 0),  -- millionths of a dollar, at the price on the day
  PRIMARY KEY (project_id, resource)
) STRICT, WITHOUT ROWID;

CREATE TABLE channel (
  channel_id TEXT PRIMARY KEY REFERENCES object (object_id),
  name       TEXT    NOT NULL,
  topic      TEXT    NOT NULL,
  kind       TEXT    NOT NULL CHECK (kind IN ('open','team','direct','assistant','group','mail')),
  members    TEXT    NOT NULL CHECK (json_valid(members)),  -- {"teams", "people", "agents"}
  address    TEXT    UNIQUE,
  mail_mode  TEXT    NOT NULL CHECK (mail_mode IN ('off','in','out','both'))
) STRICT, WITHOUT ROWID;

CREATE TABLE message (
  ordinal    INTEGER PRIMARY KEY,
  message_id TEXT    NOT NULL UNIQUE REFERENCES object (object_id),
  channel_id TEXT    NOT NULL REFERENCES channel (channel_id),
  thread_id  TEXT    REFERENCES message (message_id),  -- the message this one replies to
  author     TEXT    NOT NULL,
  acting_for TEXT,                           -- the person, team or service an agent represents
  said_at    INTEGER NOT NULL,
  text       TEXT    NOT NULL,
  about_id   TEXT,                           -- a record, app or artifact to show with it
  mail_link  TEXT    REFERENCES exchange (exchange_id),
  direction  TEXT    CHECK (direction IN ('in','out'))
) STRICT;
CREATE INDEX message_by_channel ON message (channel_id, ordinal);

CREATE TABLE calendar (
  calendar_id TEXT PRIMARY KEY REFERENCES object (object_id),
  channel_id  TEXT NOT NULL REFERENCES channel (channel_id),
  name        TEXT NOT NULL COLLATE NOCASE,
  owner       TEXT NOT NULL,
  UNIQUE (channel_id, name)
) STRICT, WITHOUT ROWID;

CREATE TABLE meeting (
  meeting_id  TEXT PRIMARY KEY,
  calendar_id TEXT NOT NULL REFERENCES calendar (calendar_id),
  organizer   TEXT NOT NULL,
  title       TEXT NOT NULL,
  starts_at   INTEGER NOT NULL,              -- Unix milliseconds
  ends_at     INTEGER NOT NULL CHECK (ends_at > starts_at),
  room        TEXT,
  version     INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX meetings_by_calendar ON meeting (calendar_id, starts_at);

CREATE TABLE artifact (
  artifact_id TEXT PRIMARY KEY REFERENCES object (object_id),
  kind        TEXT    NOT NULL CHECK (kind IN ('doc','slides','sheet','dashboard')),
  title       TEXT    NOT NULL,
  channel_id  TEXT    NOT NULL REFERENCES channel (channel_id),  -- whoever is in it can work on this
  owner       TEXT    NOT NULL,
  made_by     TEXT    NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE block (                         -- a paragraph, a slide, a row or a chart
  artifact_id  TEXT    NOT NULL REFERENCES artifact (artifact_id),
  block_id     TEXT    NOT NULL,
  position     INTEGER NOT NULL,
  version      INTEGER NOT NULL,             -- 0 until someone accepts it
  content      TEXT    NOT NULL,
  written_by   TEXT    NOT NULL,
  acting_for   TEXT,
  suggestion   TEXT,                         -- '' suggests taking the block out
  suggested_by TEXT,
  PRIMARY KEY (artifact_id, block_id),
  CHECK ((suggestion IS NULL) = (suggested_by IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE job (
  job_id TEXT PRIMARY KEY REFERENCES object(object_id),
  owner TEXT NOT NULL,
  agent TEXT NOT NULL,
  intent TEXT NOT NULL,
  command TEXT NOT NULL,
  args TEXT NOT NULL,
  project TEXT,
  interval INTEGER NOT NULL,
  remaining INTEGER NOT NULL CHECK (remaining >= 0),
  due INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  last_result TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE revision (
  seq INTEGER PRIMARY KEY,
  git_id TEXT UNIQUE NOT NULL REFERENCES object(object_id),
  app_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  branch TEXT NOT NULL,
  parent TEXT NOT NULL,
  base TEXT NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  author TEXT NOT NULL,
  created INTEGER NOT NULL,
  message TEXT NOT NULL,
  oid TEXT UNIQUE NOT NULL,
  output TEXT,
  failure TEXT,
  builds INTEGER DEFAULT 0 NOT NULL,
  blocked INTEGER DEFAULT 0 NOT NULL,
  merged_by TEXT
) STRICT;
CREATE INDEX branch_commits ON revision(app_id, branch, seq);
CREATE TABLE review (
  seq INTEGER PRIMARY KEY,
  git_id TEXT NOT NULL REFERENCES revision(git_id),
  author TEXT NOT NULL,
  note TEXT NOT NULL,
  changes INTEGER NOT NULL
) STRICT;
CREATE TABLE listing (
  record_id TEXT PRIMARY KEY REFERENCES record(record_id),
  public_id TEXT UNIQUE NOT NULL,
  projection TEXT NOT NULL CHECK (json_valid(projection))
) STRICT, WITHOUT ROWID;

CREATE TABLE prompt (
  prompt_id TEXT PRIMARY KEY REFERENCES object(object_id),
  record_id TEXT NOT NULL REFERENCES record(record_id),
  owner TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  stage TEXT NOT NULL,
  field TEXT NOT NULL,
  brief TEXT NOT NULL,
  answer TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE work (                          -- a record that an engine works on
  record_id TEXT PRIMARY KEY REFERENCES record (record_id),
  engine    TEXT    NOT NULL,
  version   INTEGER NOT NULL CHECK (version > 0),
  input     TEXT    NOT NULL CHECK (json_valid(input)),   -- what people and agents change
  output    TEXT    NOT NULL CHECK (json_valid(output)),  -- what the engine made of it
  findings  INTEGER NOT NULL CHECK (findings >= 0),       -- while there are any, nobody can sign it off
  worked_by TEXT    NOT NULL                 -- the person who answers for the last change
) STRICT, WITHOUT ROWID;

CREATE TABLE step (                          -- each thing that was tried, and what the engine said
  record_id  TEXT    NOT NULL REFERENCES work (record_id),
  n          INTEGER NOT NULL,               -- the version it made
  actor      TEXT    NOT NULL,
  acting_for TEXT,
  done_at    INTEGER NOT NULL,
  note       TEXT    NOT NULL,
  said       TEXT    NOT NULL,
  findings   INTEGER NOT NULL,
  PRIMARY KEY (record_id, n)
) STRICT, WITHOUT ROWID;

CREATE TABLE exchange (
  exchange_id TEXT PRIMARY KEY REFERENCES object (object_id),
  owner TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  channel TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT NOT NULL,
  mailbox TEXT,
  subject TEXT,
  root TEXT,
  internet_id TEXT,
  UNIQUE (mailbox, internet_id)
) STRICT, WITHOUT ROWID;
