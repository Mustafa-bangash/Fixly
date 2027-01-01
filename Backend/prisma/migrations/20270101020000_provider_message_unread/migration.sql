-- No provider read history exists before this migration.
ALTER TABLE "Message" ADD COLUMN "providerUnread" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Message_conversationId_providerUnread_idx" ON "Message" ("conversationId", "providerUnread");
