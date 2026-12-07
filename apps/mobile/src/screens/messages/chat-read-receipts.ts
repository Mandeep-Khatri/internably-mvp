type MessageIdentity = { id: string; senderId?: string; sender?: { id?: string } | null };

export function senderId(message?: MessageIdentity) {
  return message?.senderId ?? message?.sender?.id;
}

export function newestVisibleIncoming<T extends MessageIdentity>(
  newestFirst: readonly T[], viewerId: string | undefined, visibleIds: ReadonlySet<string>,
): T | undefined {
  if (!viewerId) return undefined;
  return newestFirst.find((message) => {
    const sender = senderId(message);
    return Boolean(sender && sender !== viewerId && visibleIds.has(message.id));
  });
}

export function outgoingReceipt(sentAt?: string, peerReadAt?: string | null): 'Read' | 'Unread' | undefined {
  if (!sentAt || peerReadAt === undefined) return undefined;
  const sent = Date.parse(sentAt);
  if (!Number.isFinite(sent)) return undefined;
  if (peerReadAt === null) return 'Unread';
  const read = Date.parse(peerReadAt);
  if (!Number.isFinite(read)) return undefined;
  return read >= sent ? 'Read' : 'Unread';
}

export function readNoticeThread(value: unknown) {
  if (!value || typeof value !== 'object' || !('conversationId' in value)) return undefined;
  return typeof value.conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.conversationId) ? value.conversationId : undefined;
}
