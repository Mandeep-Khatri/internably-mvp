BEGIN;

ALTER TABLE "Notification" ADD COLUMN "actorId" TEXT;

-- Existing connection notifications point to a specific request. Match its recipient too.
UPDATE "Notification" AS n
SET "actorId" = CASE WHEN n."type" = 'CONNECTION_REQUEST' THEN r."fromUserId" ELSE r."toUserId" END
FROM "ConnectionRequest" AS r
WHERE n."entityId" = r."id"
  AND (
    (n."type" = 'CONNECTION_REQUEST' AND n."userId" = r."toUserId") OR
    (n."type" = 'CONNECTION_ACCEPTED' AND n."userId" = r."fromUserId")
  );

-- Older message notifications point to conversations, not individual messages.
-- Only attribute direct conversations where the recipient is one of the two members.
WITH direct_conversations AS (
  SELECT m."conversationId", MIN(m."userId") AS first_member, MAX(m."userId") AS second_member
  FROM "ConversationMember" AS m
  JOIN (SELECT DISTINCT "entityId" FROM "Notification" WHERE "type" = 'MESSAGE') AS existing
    ON existing."entityId" = m."conversationId"
  GROUP BY m."conversationId"
  HAVING COUNT(*) = 2
)
UPDATE "Notification" AS n
SET "actorId" = CASE WHEN n."userId" = d.first_member THEN d.second_member ELSE d.first_member END
FROM direct_conversations AS d
WHERE n."type" = 'MESSAGE' AND n."entityId" = d."conversationId"
  AND n."userId" IN (d.first_member, d.second_member);

CREATE INDEX "Notification_actorId_idx" ON "Notification"("actorId");
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
