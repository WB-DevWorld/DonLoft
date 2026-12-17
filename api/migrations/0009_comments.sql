-- Review comments: threads on one version of a file, optionally pinned to a point or area, and
-- optionally shared with everyone on a review link (link_id). Reviewers on a link with comments
-- turned on may start threads and reply; only the workspace can resolve or reopen them.
CREATE TABLE comment_thread (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL,
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  link_id uuid,
  anchor jsonb,
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id) ON DELETE CASCADE,
  FOREIGN KEY (scope_id, link_id) REFERENCES file_link (scope_id, id)
);
CREATE INDEX comment_thread_file ON comment_thread (scope_id, file_id);
CREATE INDEX comment_thread_link ON comment_thread (scope_id, link_id) WHERE link_id IS NOT NULL;

CREATE TABLE comment_message (
  scope_id uuid NOT NULL,
  id uuid NOT NULL,
  thread_id uuid NOT NULL,
  author text NOT NULL CHECK (author IN ('owner', 'reviewer')),
  principal_id uuid REFERENCES principal (id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, thread_id) REFERENCES comment_thread (scope_id, id) ON DELETE CASCADE
);
CREATE INDEX comment_message_thread ON comment_message (scope_id, thread_id, created_at);
