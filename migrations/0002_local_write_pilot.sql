CREATE TABLE IF NOT EXISTS pilot_memberships (
  organization_id TEXT NOT NULL, subject TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('poster','viewer')),
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  PRIMARY KEY(organization_id, subject)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pilot_write_audit (
  organization_id TEXT NOT NULL, request_id TEXT NOT NULL,
  actor TEXT NOT NULL, action TEXT NOT NULL, record_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(organization_id, request_id),
  UNIQUE(organization_id, action, record_id)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS pilot_audit_no_update BEFORE UPDATE ON pilot_write_audit
BEGIN SELECT RAISE(ABORT,'Audit events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS pilot_audit_no_delete BEFORE DELETE ON pilot_write_audit
BEGIN SELECT RAISE(ABORT,'Audit events are append-only'); END;
CREATE TABLE IF NOT EXISTS pilot_accounts (
  organization_id TEXT NOT NULL, account_code TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  PRIMARY KEY(organization_id,account_code)
) WITHOUT ROWID;
