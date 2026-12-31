ALTER TYPE "NotificationType" ADD VALUE 'CONNECTION_REQUEST_REMINDER';

CREATE TABLE "ConnectionRequestReminder" (
    "requestId" TEXT NOT NULL,
    "hours" INTEGER NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ConnectionRequestReminder_pkey" PRIMARY KEY ("requestId", "hours"),
    CONSTRAINT "ConnectionRequestReminder_requestId_fkey"
        FOREIGN KEY ("requestId") REFERENCES "ConnectionRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ConnectionRequestReminder_dueAt_idx" ON "ConnectionRequestReminder"("dueAt");

-- Schedule only the upcoming reminders for requests already pending at rollout.
INSERT INTO "ConnectionRequestReminder" ("requestId", "hours", "dueAt")
SELECT request."id", reminder.hours, sent."sentAt" + make_interval(hours => reminder.hours)
FROM "ConnectionRequest" AS request
CROSS JOIN (VALUES (24), (72)) AS reminder(hours)
CROSS JOIN LATERAL (
    SELECT COALESCE(MAX(notification."createdAt"), request."createdAt") AS "sentAt"
    FROM "Notification" AS notification
    WHERE notification."userId" = request."toUserId"
      AND notification."entityId" = request."id"
      AND notification."type" = 'CONNECTION_REQUEST'
) AS sent
WHERE request."status" = 'PENDING'
  AND sent."sentAt" + make_interval(hours => reminder.hours) > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
