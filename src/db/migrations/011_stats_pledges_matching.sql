-- Migration 011: store total_pledged and total_matched in daily_stats_snapshots (#287)

ALTER TABLE daily_stats_snapshots
  ADD COLUMN total_pledged NUMERIC(39, 0) NOT NULL DEFAULT 0,
  ADD COLUMN total_matched NUMERIC(39, 0) NOT NULL DEFAULT 0;
