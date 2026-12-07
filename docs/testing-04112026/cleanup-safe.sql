-- Removes the data created by the 4 Nov 2026 test run — the safer replacement
-- for cleanup.sql. Written and run on 7 Dec 2026.
--
-- Differences from cleanup.sql:
--   * Foreign-key checks stay ON, and everything runs in one transaction. Rows
--     are deleted parent-first in an order the RESTRICT keys allow, so the
--     CASCADE keys remove every child row (messages, link clicks, campaign↔list
--     links, attachments, invitations, RSVP answers, follow-up steps and
--     enrolments). Nothing is left orphaned.
--   * QA rows are found by test e-mail domain, by who created them, and by name,
--     so it also catches what cleanup.sql missed ("QA List", "Past …" events).
--   * Audit entries written BY the QA accounts are removed (otherwise they would
--     turn into authorless entries). Entries by real users are kept.
--   * Settings, the bounce mailbox cursor, send counters and rate limits are not
--     touched.
--
-- Dry run (shows what would go, changes nothing):
--   sed 's/^COMMIT;$/ROLLBACK;/' docs/testing-04112026/cleanup-safe.sql | mysql --skip-ssl -uroot -h127.0.0.1 inviteflow
-- Real run: back up first (mysqldump), then
--   mysql --skip-ssl -uroot -h127.0.0.1 inviteflow < docs/testing-04112026/cleanup-safe.sql
-- Uploaded files are not deleted by SQL; remove the paths listed under "files"
-- from public/uploads afterwards.

SET FOREIGN_KEY_CHECKS = 1;
START TRANSACTION;

CREATE TEMPORARY TABLE qa_users     AS SELECT id FROM users WHERE email LIKE '%@example.test';
CREATE TEMPORARY TABLE qa_contacts  AS SELECT id FROM contacts
  WHERE email LIKE '%@example.test' OR (email IS NULL AND name = 'No Email Co' AND organisation LIKE 'NoMail%');
CREATE TEMPORARY TABLE qa_campaigns AS SELECT id FROM campaigns
  WHERE created_by_id IN (SELECT id FROM qa_users) OR name LIKE 'QA Camp%' OR name LIKE 'Sched %' OR name LIKE 'Past %';
CREATE TEMPORARY TABLE qa_events    AS SELECT id FROM events
  WHERE created_by_id IN (SELECT id FROM qa_users) OR name LIKE 'QA %' OR name LIKE 'Past %';
CREATE TEMPORARY TABLE qa_templates AS SELECT id FROM templates
  WHERE updated_by_id IN (SELECT id FROM qa_users) OR name LIKE 'T2 %' OR name LIKE 'T %' OR name LIKE 'NoUnsub %';
CREATE TEMPORARY TABLE qa_sequences AS SELECT id FROM sequences
  WHERE created_by_id IN (SELECT id FROM qa_users) OR name LIKE 'Seq %' OR name LIKE 'Order %' OR name LIKE 'NoRsvp %';
CREATE TEMPORARY TABLE qa_lists     AS SELECT id FROM contact_lists
  WHERE name IN ('QA List', 'rbac list') OR name LIKE 'Camp List %' OR name LIKE 'List %' OR name LIKE 'Renamed %'
     OR name LIKE 'rbac list %' OR name LIKE 'Imported%';
CREATE TEMPORARY TABLE qa_imports   AS SELECT id FROM import_batches WHERE created_by_id IN (SELECT id FROM qa_users);

SELECT 'to delete' AS what,
  (SELECT COUNT(*) FROM qa_users) users, (SELECT COUNT(*) FROM qa_contacts) contacts,
  (SELECT COUNT(*) FROM qa_lists) lists, (SELECT COUNT(*) FROM qa_templates) templates,
  (SELECT COUNT(*) FROM qa_campaigns) campaigns, (SELECT COUNT(*) FROM qa_events) events,
  (SELECT COUNT(*) FROM qa_sequences) sequences, (SELECT COUNT(*) FROM qa_imports) imports;

SELECT 'files' AS what, storage_path FROM attachments
  WHERE campaign_id IN (SELECT id FROM qa_campaigns) OR uploaded_by_id IN (SELECT id FROM qa_users)
     OR rsvp_response_id IN (SELECT r.id FROM rsvp_responses r JOIN invitations i ON i.id = r.invitation_id
                             WHERE i.event_id IN (SELECT id FROM qa_events) OR i.contact_id IN (SELECT id FROM qa_contacts))
UNION ALL SELECT 'files', storage_path FROM import_batches WHERE id IN (SELECT id FROM qa_imports) AND storage_path IS NOT NULL
UNION ALL SELECT 'files', banner_path FROM events WHERE id IN (SELECT id FROM qa_events) AND banner_path IS NOT NULL;

-- SET NULL keys would only unlink these, so remove them outright first.
DELETE FROM unsubscribe_tokens WHERE email LIKE '%@example.test' OR campaign_id IN (SELECT id FROM qa_campaigns)
  OR message_id IN (SELECT id FROM messages WHERE campaign_id IN (SELECT id FROM qa_campaigns) OR contact_id IN (SELECT id FROM qa_contacts));
DELETE FROM bounces WHERE campaign_id IN (SELECT id FROM qa_campaigns)
  OR message_id IN (SELECT id FROM messages WHERE campaign_id IN (SELECT id FROM qa_campaigns) OR contact_id IN (SELECT id FROM qa_contacts));
DELETE FROM attachments WHERE uploaded_by_id IN (SELECT id FROM qa_users) AND campaign_id IS NULL AND rsvp_response_id IS NULL;

-- Parent-first, in the order the RESTRICT keys allow; CASCADE removes the children.
DELETE FROM sequences      WHERE id IN (SELECT id FROM qa_sequences);  -- steps, enrolments
DELETE FROM campaigns      WHERE id IN (SELECT id FROM qa_campaigns);  -- messages, link clicks, attachments, list links, tracked links
DELETE FROM events         WHERE id IN (SELECT id FROM qa_events);     -- invitations, RSVP answers, their attachments
DELETE FROM templates      WHERE id IN (SELECT id FROM qa_templates);
DELETE FROM contacts       WHERE id IN (SELECT id FROM qa_contacts);   -- list memberships, invitations, messages, enrolments
DELETE FROM contact_lists  WHERE id IN (SELECT id FROM qa_lists);
DELETE FROM import_batches WHERE id IN (SELECT id FROM qa_imports);
DELETE FROM suppressions   WHERE email LIKE '%@example.test' OR created_by_id IN (SELECT id FROM qa_users);
DELETE FROM audit_logs     WHERE user_id IN (SELECT id FROM qa_users);
DELETE FROM users          WHERE id IN (SELECT id FROM qa_users);

SELECT 'left' AS what,
  (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM contacts) contacts, (SELECT COUNT(*) FROM contact_lists) lists,
  (SELECT COUNT(*) FROM templates) templates, (SELECT COUNT(*) FROM campaigns) campaigns, (SELECT COUNT(*) FROM events) events,
  (SELECT COUNT(*) FROM sequences) sequences, (SELECT COUNT(*) FROM import_batches) imports, (SELECT COUNT(*) FROM messages) messages,
  (SELECT COUNT(*) FROM invitations) invitations, (SELECT COUNT(*) FROM attachments) attachments,
  (SELECT COUNT(*) FROM unsubscribe_tokens) unsub_tokens, (SELECT COUNT(*) FROM audit_logs) audit_logs;

COMMIT;
