ALTER TABLE "ConversationMember"
  ADD COLUMN "groupMuted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "groupNotificationsResumedAt" TIMESTAMP(3);

CREATE TABLE "ChatGroupPhoto" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "data" BYTEA NOT NULL,
  CONSTRAINT "ChatGroupPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ChatGroupPhoto_conversationId_fkey" FOREIGN KEY ("conversationId")
    REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ChatGroupPhoto_conversationId_key" ON "ChatGroupPhoto"("conversationId");
