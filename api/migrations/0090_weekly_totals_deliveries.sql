-- Weekly totals (src/weeks.ts, migration 0076) also count links with several files and clients' answers.
CREATE INDEX delivery_first_opened ON delivery (first_opened_at) WHERE first_opened_at IS NOT NULL;

-- Keep the actions equal to src/weeks.ts; api/tests/operator.test.ts compares them.
DROP INDEX activity_sending;
CREATE INDEX activity_sending ON activity (at) WHERE action IN
  ('access.granted', 'invite.created', 'review.created', 'page.published', 'collection.published', 'delivery.sent',
   'comment.added', 'request.received', 'review.approved', 'review.changes', 'delivery.approved', 'delivery.changes');
