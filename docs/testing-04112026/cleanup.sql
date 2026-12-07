-- Removes the data created by the 4 Nov 2026 test run. NOT executed automatically.
-- Review, then:  mysql --skip-ssl -uroot -h127.0.0.1 inviteflow < docs/testing-04112026/cleanup.sql
-- Everything it touches is addressed through @example.test e-mails or QA-named rows.
SET FOREIGN_KEY_CHECKS = 0;
DELETE FROM link_clicks   WHERE message_id IN (SELECT id FROM messages WHERE email LIKE '%@example.test');
DELETE FROM unsubscribe_tokens WHERE email LIKE '%@example.test';
DELETE FROM messages      WHERE email LIKE '%@example.test';
DELETE FROM suppressions  WHERE email LIKE '%@example.test';
DELETE FROM invitations   WHERE contact_id IN (SELECT id FROM contacts WHERE email LIKE '%@example.test' OR organisation LIKE 'NoMail%' OR name = 'No Email Co');
DELETE FROM contact_list_members WHERE contact_id IN (SELECT id FROM contacts WHERE email LIKE '%@example.test' OR organisation LIKE 'NoMail%' OR name = 'No Email Co');
DELETE FROM contacts      WHERE email LIKE '%@example.test' OR organisation LIKE 'NoMail%' OR name = 'No Email Co';
DELETE FROM campaigns     WHERE name LIKE 'QA Camp%' OR name LIKE 'Sched %' OR name LIKE 'Past %';
DELETE FROM contact_lists WHERE name LIKE 'List %' OR name LIKE 'Renamed %' OR name LIKE 'Camp List %' OR name LIKE 'rbac list%' OR name LIKE 'Imported%';
DELETE FROM events        WHERE name LIKE 'QA %';
DELETE FROM sequences     WHERE name LIKE 'Seq %' OR name LIKE 'NoRsvp %' OR name LIKE 'Order %';
DELETE FROM templates     WHERE name LIKE 'T %' OR name LIKE 'T2 %' OR name LIKE 'NoUnsub %';
DELETE FROM users         WHERE email LIKE '%@example.test';   -- includes qa-admin / qa-manager / qa-viewer (known password!)
SET FOREIGN_KEY_CHECKS = 1;
