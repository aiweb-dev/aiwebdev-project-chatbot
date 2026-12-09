-- Newest request wins when saving a chat (responsive-chat-feedback design D5).
-- claimChat bumps request_seq and hands the request its number; saveChat
-- writes only while saved_seq is lower, then records its own number. A save
-- from an older request that lands late (a stopped reply, a confirmation's
-- paused half) therefore can't overwrite a newer turn.
ALTER TABLE chats ADD COLUMN request_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN saved_seq   INTEGER NOT NULL DEFAULT 0;
