-- books cell. `purchase_order` is new; the rest is spec section 6.3, unchanged.
CREATE TABLE purchase_order (
  po_id        TEXT PRIMARY KEY REFERENCES object (object_id),
  vendor       TEXT    NOT NULL,
  purpose      TEXT    NOT NULL,
  requested_by TEXT    NOT NULL,
  cost_center  TEXT    NOT NULL,
  currency     TEXT    NOT NULL CHECK (length(currency) = 3),
  amount       INTEGER NOT NULL CHECK (amount > 0),    -- minor units
  approved_by  TEXT CHECK (approved_by <> requested_by),
  status TEXT NOT NULL DEFAULT 'Requested' CHECK (status IN ('Requested','Withdrawn','Declined','Approved','Received','Matched')),
  reason TEXT,
  invoice TEXT,
  UNIQUE (vendor, invoice)
) STRICT, WITHOUT ROWID;

CREATE TABLE account (
  account_id TEXT PRIMARY KEY,               -- '2150'
  name       TEXT NOT NULL,
  book       TEXT NOT NULL CHECK (book IN ('actual','commitment')),
  kind       TEXT NOT NULL CHECK (kind IN ('asset','liability','equity','revenue','expense','memo')),
  UNIQUE (account_id, book)
) STRICT, WITHOUT ROWID;

CREATE TABLE period (
  period_id TEXT PRIMARY KEY,                -- '2027-03'
  state     TEXT NOT NULL CHECK (state IN ('open','closing','closed'))
) STRICT, WITHOUT ROWID;

CREATE TABLE journal (
  journal_id   TEXT PRIMARY KEY,
  book         TEXT NOT NULL CHECK (book IN ('actual','commitment')),
  period_id    TEXT NOT NULL REFERENCES period (period_id),
  posted_on    TEXT NOT NULL,                -- accounting date
  source_event TEXT NOT NULL,                -- the business event behind it
  rule_id      TEXT NOT NULL,                -- 'bill_matched.v1', or 'manual'
  reverses     TEXT UNIQUE REFERENCES journal (journal_id),
  sealed       INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0, 1)),
  UNIQUE (source_event, rule_id, book),
  UNIQUE (journal_id, book)
) STRICT, WITHOUT ROWID;

CREATE TABLE posting (
  journal_id   TEXT    NOT NULL,
  line         INTEGER NOT NULL,
  book         TEXT    NOT NULL,
  account_id   TEXT    NOT NULL,
  currency     TEXT    NOT NULL CHECK (length(currency) = 3),
  amount       INTEGER NOT NULL,             -- minor units; debit positive, credit negative
  home_amount  INTEGER NOT NULL,             -- same, in the entity's own currency
  cost_center  TEXT,
  counterparty TEXT,
  PRIMARY KEY (journal_id, line),
  FOREIGN KEY (journal_id, book) REFERENCES journal (journal_id, book),
  FOREIGN KEY (account_id, book) REFERENCES account (account_id, book)
) STRICT, WITHOUT ROWID;
CREATE INDEX posting_by_account ON posting (account_id, journal_id);

CREATE TRIGGER journal_seal BEFORE UPDATE OF sealed ON journal WHEN NEW.sealed = 1
BEGIN
  SELECT RAISE(ABORT, 'a journal needs at least two lines')
    WHERE (SELECT count(*) FROM posting WHERE journal_id = NEW.journal_id) < 2;
  SELECT RAISE(ABORT, 'journal does not balance')
    WHERE (SELECT sum(home_amount) FROM posting WHERE journal_id = NEW.journal_id) <> 0;
  SELECT RAISE(ABORT, 'single-currency journal does not balance')
    WHERE (SELECT count(DISTINCT currency) = 1 AND sum(amount) <> 0
             FROM posting WHERE journal_id = NEW.journal_id);
  SELECT RAISE(ABORT, 'period is closed')
    WHERE (SELECT state FROM period WHERE period_id = NEW.period_id) = 'closed';
END;

CREATE TRIGGER journal_frozen BEFORE UPDATE ON journal WHEN OLD.sealed = 1
BEGIN SELECT RAISE(ABORT, 'sealed journals never change; post a reversal'); END;
CREATE TRIGGER journal_kept BEFORE DELETE ON journal WHEN OLD.sealed = 1
BEGIN SELECT RAISE(ABORT, 'sealed journals never change; post a reversal'); END;
CREATE TRIGGER posting_added BEFORE INSERT ON posting
WHEN (SELECT sealed FROM journal WHERE journal_id = NEW.journal_id) = 1
BEGIN SELECT RAISE(ABORT, 'sealed journals never change; post a reversal'); END;
CREATE TRIGGER posting_changed BEFORE UPDATE ON posting
WHEN (SELECT sealed FROM journal WHERE journal_id = OLD.journal_id) = 1
BEGIN SELECT RAISE(ABORT, 'sealed journals never change; post a reversal'); END;
CREATE TRIGGER posting_removed BEFORE DELETE ON posting
WHEN (SELECT sealed FROM journal WHERE journal_id = OLD.journal_id) = 1
BEGIN SELECT RAISE(ABORT, 'sealed journals never change; post a reversal'); END;

CREATE VIEW trial_balance AS
SELECT p.book, j.period_id, p.account_id, sum(p.home_amount) AS net
  FROM posting p JOIN journal j USING (journal_id)
 WHERE j.sealed = 1
 GROUP BY p.book, j.period_id, p.account_id;

-- A single immutable instruction per source, even when the bank loses its reply.
CREATE TABLE transfer (
  transfer_id TEXT PRIMARY KEY REFERENCES object (object_id),
  source TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  rail TEXT NOT NULL,
  reference TEXT NOT NULL,
  beneficiary TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  withheld INTEGER NOT NULL,
  requester TEXT,
  status TEXT NOT NULL,
  released_by TEXT,
  detail TEXT NOT NULL,
  attempt INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Simulated bank statement, separate from the bookkeeper's chart of accounts.
-- A settlement and a subsequent reversal have different external references.
CREATE TABLE statement (
  reference TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES transfer (transfer_id),
  attempt INTEGER NOT NULL CHECK (attempt > 0),
  reversal INTEGER NOT NULL CHECK (reversal IN (0, 1)),
  posted_on TEXT NOT NULL,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  source_event TEXT UNIQUE NOT NULL,
  UNIQUE (transfer_id, attempt, reversal)
) STRICT, WITHOUT ROWID;
