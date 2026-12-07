ALTER TYPE "MessageType" ADD VALUE 'PHOTO';

CREATE TABLE "MessagePhoto" (
    "messageId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    CONSTRAINT "MessagePhoto_pkey" PRIMARY KEY ("messageId")
);

ALTER TABLE "MessagePhoto" ADD CONSTRAINT "MessagePhoto_messageId_fkey"
    FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
