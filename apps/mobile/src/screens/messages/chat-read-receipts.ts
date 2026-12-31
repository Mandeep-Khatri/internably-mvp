type MessageIdentity = { id: string; senderId?: string; sender?: { id?: string } | null };
type GroupReader = { user?: { id: string }; joinedAt?: string; lastReadAt?: string | null };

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

export function groupReadersByMessage<T extends GroupReader>(
  newestFirst: readonly (MessageIdentity & { createdAt?: string })[], members: readonly T[] | undefined, viewerId: string | undefined,
) {
  const receipts = new Map<string, T[]>();
  if (!viewerId || !members?.length) return receipts;

  const messages = newestFirst.map((message) => ({
    id: message.id,
    authorId: senderId(message),
    sentAt: Date.parse(message.createdAt ?? ''),
  }));
  for (const member of members) {
    const readerId = member.user?.id;
    if (!readerId || readerId === viewerId) continue;
    const readAt = Date.parse(member.lastReadAt ?? '');
    const joinedAt = Date.parse(member.joinedAt ?? '');
    // When a member joins, their initial cursor skips unread notifications for older messages.
    if (!Number.isFinite(readAt) || !Number.isFinite(joinedAt) || readAt <= joinedAt) continue;

    const message = messages.find(({ authorId, sentAt }) =>
      authorId && authorId !== readerId && sentAt >= joinedAt && sentAt <= readAt);
    if (!message) continue;
    const readers = receipts.get(message.id);
    if (readers) readers.push(member);
    else receipts.set(message.id, [member]);
  }
  return receipts;
}

export function readNoticeThread(value: unknown) {
  if (!value || typeof value !== 'object' || !('conversationId' in value)) return undefined;
  return typeof value.conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.conversationId) ? value.conversationId : undefined;
}
