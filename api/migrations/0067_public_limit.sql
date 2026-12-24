-- What one workspace's links and public pages may send in a day, once an operator has chosen it on
-- the Operations page. No row: the server's own setting (DONLOFT_PUBLIC_DAILY_BYTES) applies.
CREATE TABLE public_limit (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  -- 0: no limit.
  daily_bytes bigint NOT NULL CHECK (daily_bytes >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
