ALTER TABLE "PushDevice" ADD COLUMN "sessionId" TEXT;

CREATE INDEX "PushDevice_sessionId_idx" ON "PushDevice"("sessionId");

ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "RefreshToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;
