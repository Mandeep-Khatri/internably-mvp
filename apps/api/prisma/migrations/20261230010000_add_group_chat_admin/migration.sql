ALTER TYPE "MessagingRequestStatus" ADD VALUE 'DEPARTED';

ALTER TABLE "Conversation" ADD COLUMN "groupAdminId" TEXT;

-- Existing group keys start with the creator's user ID. If the creator's
-- account no longer exists, choose the earliest current member.
UPDATE "Conversation" AS group_chat
SET "groupAdminId" = (
  SELECT member."userId"
  FROM "ConversationMember" AS member
  WHERE member."conversationId" = group_chat."id"
  ORDER BY (member."userId" = substring(group_chat."groupKey" from '^\["([^"]+)"')) DESC NULLS LAST,
           member."joinedAt", member."userId"
  LIMIT 1
)
WHERE group_chat."groupKey" IS NOT NULL;

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_groupAdminId_fkey"
  FOREIGN KEY ("groupAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Conversation_groupAdminId_idx" ON "Conversation"("groupAdminId");
