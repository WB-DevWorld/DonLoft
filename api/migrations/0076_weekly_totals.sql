-- Weekly totals for operators (src/weeks.ts, docs/31-usage-and-plans.md): how many people send, and how many
-- of the things they sent are opened and answered. Numbers only.

-- When anyone first opened a review link. Never who, nor how often.
ALTER TABLE file_link ADD COLUMN first_opened_at timestamptz;
CREATE INDEX file_link_first_opened ON file_link (first_opened_at) WHERE first_opened_at IS NOT NULL;

-- The history of sending and answering across workspaces. Keep the actions equal to src/weeks.ts.
CREATE INDEX activity_sending ON activity (at) WHERE action IN
  ('access.granted', 'invite.created', 'review.created', 'page.published', 'collection.published', 'comment.added', 'request.received');
