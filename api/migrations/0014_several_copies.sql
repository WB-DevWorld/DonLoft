-- What several copies of the API need to share (docs/ops/copies.md).

-- Timed work (src/jobs.ts): one row per job, so one copy runs it at a time. lease_token names the
-- run that holds it; a run whose copy stopped is taken over once lease_until passes.
CREATE TABLE scheduled_job (
  name text PRIMARY KEY,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  -- Failed runs since the last good one, and what the latest said.
  failures integer NOT NULL DEFAULT 0,
  last_error text
);

-- Request counts (src/ratelimit.ts). Unlogged: a count lives a minute and is not worth writing to
-- disk or keeping in backups, and keys hold visitors' addresses. A database crash empties it.
CREATE UNLOGGED TABLE rate_limit (
  key text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL
) WITH (fillfactor = 50);

-- A photo whose sizes failed waits before the next try.
ALTER TABLE processing_job ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
