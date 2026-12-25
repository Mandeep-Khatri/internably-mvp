CREATE TYPE "ReactionKind" AS ENUM ('LOVE', 'LIKE', 'FIRE', 'LAUGH');

ALTER TABLE "Like" ADD COLUMN "kind" "ReactionKind" NOT NULL DEFAULT 'LIKE';

CREATE TABLE "CommentReaction" (
    "commentId" TEXT NOT NULL REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" "ReactionKind" NOT NULL,
    CONSTRAINT "CommentReaction_pkey" PRIMARY KEY ("commentId", "userId")
);

CREATE TABLE "MessageReaction" (
    "messageId" TEXT NOT NULL REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" "ReactionKind" NOT NULL,
    CONSTRAINT "MessageReaction_pkey" PRIMARY KEY ("messageId", "userId")
);

CREATE INDEX "CommentReaction_userId_idx" ON "CommentReaction"("userId");
CREATE INDEX "MessageReaction_userId_idx" ON "MessageReaction"("userId");
