-- Files that may not be deleted for good (src/holds.ts, docs/32-evidence.md). A hold covers a file and
-- every version of it. It never stops a move to Trash, which can be undone; it stops the end of it.

CREATE TABLE file_hold (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  -- retention ends by itself on a date; legal_hold lasts until somebody ends it.
  kind text NOT NULL CHECK (kind IN ('retention', 'legal_hold')),
  -- governance may be ended early, with a reason; compliance by nobody, and only ever extended.
  mode text CHECK (mode IN ('governance', 'compliance')),
  retain_until timestamptz,
  -- app: the connected app whose storage it is. operator: DonLoft's own staff.
  placed_as text NOT NULL CHECK (placed_as IN ('app', 'operator')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  -- What it belongs to in the system that asked, such as a case number.
  reference text CHECK (length(reference) BETWEEN 1 AND 200),
  placed_by uuid NOT NULL REFERENCES principal (id),
  placed_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid REFERENCES principal (id),
  released_at timestamptz,
  release_reason text CHECK (length(release_reason) BETWEEN 1 AND 500),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  CHECK ((kind = 'retention') = (mode IS NOT NULL AND retain_until IS NOT NULL)),
  CHECK (kind = 'retention' OR (mode IS NULL AND retain_until IS NULL)),
  CHECK ((released_at IS NULL) = (released_by IS NULL)),
  CHECK ((released_at IS NULL) = (release_reason IS NULL))
);
CREATE INDEX file_hold_open ON file_hold (scope_id, file_id) WHERE released_at IS NULL;
CREATE INDEX file_hold_by_reference ON file_hold (reference) WHERE released_at IS NULL;

-- The rules below hold whatever the code above them does.

CREATE FUNCTION file_is_held(scope uuid, file uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM file_hold h WHERE h.scope_id = scope AND h.file_id = file
    AND h.released_at IS NULL AND (h.retain_until IS NULL OR h.retain_until > now()))
$$;

CREATE FUNCTION refuse_purging_held() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF file_is_held(OLD.scope_id, OLD.id) THEN
    RAISE EXCEPTION 'file is held' USING ERRCODE = 'DL001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entry_held BEFORE UPDATE OF state ON entry FOR EACH ROW
  WHEN (NEW.state = 'purged' AND OLD.state <> 'purged') EXECUTE FUNCTION refuse_purging_held();

-- The stored copy that is read may not go while any held file has a version with these contents.
CREATE FUNCTION refuse_retiring_held() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM file_version v WHERE v.scope_id = OLD.scope_id AND v.content_id = OLD.content_id
      AND file_is_held(v.scope_id, v.file_id)) THEN
    RAISE EXCEPTION 'file is held' USING ERRCODE = 'DL001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER placement_held BEFORE UPDATE OF status ON placement FOR EACH ROW
  WHEN (OLD.preferred AND OLD.status = 'verified' AND NEW.status = 'retired') EXECUTE FUNCTION refuse_retiring_held();
CREATE INDEX IF NOT EXISTS file_version_by_content ON file_version (scope_id, content_id);

-- A hold is a record: it is never deleted, only its date moves or its end is written, once.
CREATE FUNCTION guard_file_hold() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'holds are never deleted' USING ERRCODE = 'DL002';
  END IF;
  IF OLD.released_at IS NOT NULL
    OR (NEW.scope_id, NEW.id, NEW.file_id, NEW.kind, NEW.placed_as, NEW.reason, NEW.placed_by, NEW.placed_at)
      IS DISTINCT FROM (OLD.scope_id, OLD.id, OLD.file_id, OLD.kind, OLD.placed_as, OLD.reason, OLD.placed_by, OLD.placed_at)
    OR NEW.mode IS DISTINCT FROM OLD.mode OR NEW.reference IS DISTINCT FROM OLD.reference
    OR (OLD.mode = 'compliance' AND OLD.retain_until > now()
      AND (NEW.retain_until < OLD.retain_until OR NEW.released_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'this hold cannot be changed like that' USING ERRCODE = 'DL002';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER file_hold_guard BEFORE UPDATE OR DELETE ON file_hold FOR EACH ROW EXECUTE FUNCTION guard_file_hold();
