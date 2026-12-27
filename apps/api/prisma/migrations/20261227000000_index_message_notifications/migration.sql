CREATE INDEX "Message_conversationId_createdAt_idx"
  ON "Message"("conversationId", "createdAt");

CREATE INDEX "Notification_userId_type_entityId_createdAt_idx"
  ON "Notification"("userId", "type", "entityId", "createdAt");
