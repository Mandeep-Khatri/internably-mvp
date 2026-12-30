CREATE TYPE "MessagingRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

ALTER TABLE "PushDevice" ADD COLUMN "supportsChatGroups" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Conversation"
  ADD COLUMN "directKey" TEXT,
  ADD COLUMN "groupKey" TEXT,
  ADD COLUMN "title" TEXT,
  ADD COLUMN "allowsNonPeerMessages" BOOLEAN NOT NULL DEFAULT false;

-- Keep legacy threads and their messages. Reopen the most recently active thread for each pair.
WITH pairs AS (
  SELECT "conversationId", string_agg("userId", ':' ORDER BY "userId" COLLATE "C") AS key
  FROM "ConversationMember" GROUP BY "conversationId" HAVING COUNT(*) = 2
), canonical AS (
  SELECT DISTINCT ON (pairs.key) pairs.key, pairs."conversationId"
  FROM pairs JOIN "Conversation" c ON c.id = pairs."conversationId"
  ORDER BY pairs.key, COALESCE((
    SELECT MAX(m."createdAt") FROM "Message" m WHERE m."conversationId" = c.id
  ), c."createdAt") DESC, c.id
)
UPDATE "Conversation" c SET "directKey" = canonical.key
FROM canonical WHERE c.id = canonical."conversationId";

CREATE UNIQUE INDEX "Conversation_directKey_key" ON "Conversation"("directKey");
CREATE UNIQUE INDEX "Conversation_groupKey_key" ON "Conversation"("groupKey");
CREATE INDEX "ConversationMember_userId_idx" ON "ConversationMember"("userId");

CREATE TABLE "DirectMessageRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "pairKey" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "status" "MessagingRequestStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DirectMessageRequest_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DirectMessageRequest_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DirectMessageRequest_pairKey_key" ON "DirectMessageRequest"("pairKey");
CREATE INDEX "DirectMessageRequest_recipientId_status_createdAt_idx" ON "DirectMessageRequest"("recipientId", "status", "createdAt");
CREATE INDEX "DirectMessageRequest_senderId_idx" ON "DirectMessageRequest"("senderId");

CREATE TABLE "ChatGroupInvitation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "conversationId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "status" "MessagingRequestStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatGroupInvitation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChatGroupInvitation_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChatGroupInvitation_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ChatGroupInvitation_conversationId_recipientId_key" ON "ChatGroupInvitation"("conversationId", "recipientId");
CREATE INDEX "ChatGroupInvitation_recipientId_status_createdAt_idx" ON "ChatGroupInvitation"("recipientId", "status", "createdAt");
CREATE INDEX "ChatGroupInvitation_senderId_idx" ON "ChatGroupInvitation"("senderId");
