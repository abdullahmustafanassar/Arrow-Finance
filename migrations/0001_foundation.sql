CREATE TABLE IF NOT EXISTS pilot_postings (
  organization_id TEXT NOT NULL,
  posting_id TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL CHECK (credit_account <> debit_account),
  currency TEXT NOT NULL CHECK (currency = 'EGP'),
  amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor)='integer' AND amount_minor BETWEEN 1 AND 100000000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (organization_id, posting_id),
  UNIQUE (organization_id, source_ref)
) WITHOUT ROWID;
