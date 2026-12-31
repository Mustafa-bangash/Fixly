-- Historical messages have no read records. Only new provider sends start unread.
ALTER TABLE "Message" ADD COLUMN "customerUnread" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Message_conversationId_customerUnread_idx" ON "Message" ("conversationId", "customerUnread");
