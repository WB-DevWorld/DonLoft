-- Department folders (docs/departments.md): a folder at the top of a team's workspace that only its
-- members and the team's managers can open.
CREATE TABLE department (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  folder_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, folder_id),
  FOREIGN KEY (scope_id, folder_id) REFERENCES entry (scope_id, id)
);
-- Managers are not listed: they manage every department.
CREATE TABLE department_member (
  scope_id uuid NOT NULL,
  folder_id uuid NOT NULL,
  principal_id uuid NOT NULL REFERENCES principal (id),
  role text NOT NULL CHECK (role IN ('viewer', 'editor')),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, folder_id, principal_id),
  FOREIGN KEY (scope_id, folder_id) REFERENCES department (scope_id, folder_id) ON DELETE CASCADE
);
CREATE INDEX department_member_person ON department_member (scope_id, principal_id);

-- The department everything in it belongs to, so that each list can leave it out without walking the
-- folders. The database keeps it right by itself, whichever way something is moved or added.
-- The functions keep the schema they were made in: a restore runs them with an empty search_path.
ALTER TABLE entry ADD COLUMN department_id uuid;
CREATE INDEX entry_department ON entry (scope_id, department_id) WHERE department_id IS NOT NULL;

CREATE FUNCTION set_department() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.department_id := (SELECT d.folder_id FROM department d WHERE d.scope_id = NEW.scope_id AND d.folder_id = NEW.id);
  ELSE
    IF EXISTS (SELECT 1 FROM department d WHERE d.scope_id = NEW.scope_id AND d.folder_id = NEW.id) THEN
      RAISE EXCEPTION 'a department stays at the top of its workspace';
    END IF;
    NEW.department_id := (SELECT p.department_id FROM entry p WHERE p.scope_id = NEW.scope_id AND p.id = NEW.parent_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entry_department_set BEFORE INSERT OR UPDATE OF parent_id, department_id ON entry
  FOR EACH ROW EXECUTE FUNCTION set_department();

CREATE FUNCTION pass_department() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  UPDATE entry SET department_id = NEW.department_id WHERE scope_id = NEW.scope_id AND parent_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER entry_department_pass AFTER UPDATE OF parent_id, department_id ON entry
  FOR EACH ROW WHEN (OLD.department_id IS DISTINCT FROM NEW.department_id) EXECUTE FUNCTION pass_department();
