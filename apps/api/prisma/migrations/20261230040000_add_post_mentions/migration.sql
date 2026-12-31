ALTER TYPE "NotificationType" ADD VALUE 'POST_MENTION';

CREATE TABLE "PostMention" (
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "offsets" INTEGER[],
    CONSTRAINT "PostMention_pkey" PRIMARY KEY ("postId", "userId")
);

CREATE INDEX "PostMention_userId_idx" ON "PostMention"("userId");

ALTER TABLE "PostMention" ADD CONSTRAINT "PostMention_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PostMention" ADD CONSTRAINT "PostMention_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
