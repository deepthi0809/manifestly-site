-- Manifest & Bloom push server: one row per device, one row per reminder time.
CREATE TABLE IF NOT EXISTS subscriptions (
  endpoint TEXT PRIMARY KEY,
  tz TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reminder_times (
  endpoint TEXT NOT NULL,
  tz TEXT NOT NULL,
  time TEXT NOT NULL,
  PRIMARY KEY (endpoint, time)
);
CREATE INDEX IF NOT EXISTS idx_reminder_times_due ON reminder_times (tz, time);
