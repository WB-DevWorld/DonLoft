-- Usage metering, plan limits and running costs (docs/31-usage-and-plans.md). DonLoft measures and
-- enforces; it takes no payments and holds no prices or revenue.

-- What left DonLoft, per workspace, UTC day and kind. Written in batches by src/meter.ts.
CREATE TABLE usage_transfer (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('files', 'previews', 'shared', 'links', 'export')),
  bytes bigint NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  requests bigint NOT NULL DEFAULT 0 CHECK (requests >= 0),
  PRIMARY KEY (scope_id, day, kind)
);
CREATE INDEX usage_transfer_by_day ON usage_transfer (day);
CREATE INDEX usage_entry_by_scope_time ON usage_entry (scope_id, at);

-- Limits an operator can give a workspace. quota.limit_bytes stays the limit that is enforced; it
-- follows the plan. A workspace without a plan has the server's own defaults.
CREATE TABLE plan (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  storage_bytes bigint NOT NULL CHECK (storage_bytes >= 0),
  -- Largest single file. Null: the server's own limit.
  max_upload_bytes bigint CHECK (max_upload_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX plan_one_name ON plan (lower(name));
ALTER TABLE quota ADD COLUMN plan_id uuid REFERENCES plan (id);
CREATE INDEX quota_by_plan ON quota (plan_id) WHERE plan_id IS NOT NULL;

-- Bills DonLoft's operators paid or owe, typed in from the invoice. Removed rows are kept.
CREATE TABLE running_cost (
  id uuid PRIMARY KEY,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  supplier text NOT NULL CHECK (length(supplier) BETWEEN 1 AND 80),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  currency text NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP', 'GHS')),
  -- In cents (or pesewas).
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX running_cost_by_month ON running_cost (month) WHERE removed_at IS NULL;
