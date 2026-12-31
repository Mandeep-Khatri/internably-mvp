CREATE TABLE "MessageMention" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "offsets" INTEGER[],
    CONSTRAINT "MessageMention_pkey" PRIMARY KEY ("messageId", "userId")
);

CREATE INDEX "MessageMention_userId_idx" ON "MessageMention"("userId");

ALTER TABLE "MessageMention" ADD CONSTRAINT "MessageMention_messageId_fkey"
    FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MessageMention" ADD CONSTRAINT "MessageMention_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
