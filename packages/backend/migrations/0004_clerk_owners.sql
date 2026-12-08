-- Owners become Clerk user ids (design D1), so rows owned by Access emails or
-- "local" can't be matched to anyone. Course test data: clear it.
DELETE FROM messages;
DELETE FROM chats;
DELETE FROM bug_reports;
DELETE FROM issue_tracker_tokens;

-- The per-conversation token cap is gone (users pay through their own gateway).
ALTER TABLE chats DROP COLUMN token_total;
