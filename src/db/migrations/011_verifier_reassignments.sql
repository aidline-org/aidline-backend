-- Migration 011: store campaign verifier reassignment history (#283)

CREATE TABLE verifier_reassignments (
  event_id     TEXT PRIMARY KEY,
  campaign_id  BIGINT NOT NULL REFERENCES campaigns (id),
  old_verifier TEXT NOT NULL,
  new_verifier TEXT NOT NULL,
  ledger       INTEGER NOT NULL,
  tx_hash      TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX verifier_reassignments_campaign_idx
  ON verifier_reassignments (campaign_id, created_at ASC, ledger ASC);
