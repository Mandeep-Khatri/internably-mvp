import type { QueryClient } from '@tanstack/react-query';
import type { ConversationSummary } from '@/api/resources';

export type ChatClearNotice = { conversationId: string; clearedAt: string };

export function isChatClearNotice(value: unknown): value is ChatClearNotice {
  if (!value || typeof value !== 'object') return false;
  const { conversationId, clearedAt } = value as Partial<ChatClearNotice>;
  return typeof conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(conversationId)
    && typeof clearedAt === 'string' && Number.isFinite(Date.parse(clearedAt));
}

type Notification = { entityId?: string | null; type?: string; createdAt?: string };

export async function clearChatCaches(client: QueryClient, { conversationId, clearedAt }: ChatClearNotice) {
  const messagesKey = ['messages', conversationId];
  const cutoff = Date.parse(clearedAt);
  const isNew = (date?: string) => date != null && Date.parse(date) > cutoff;

  await Promise.all([['conversations'], messagesKey, ['notifications']].map((queryKey) => client.cancelQueries({ queryKey })));
  client.setQueryData<ConversationSummary[]>(['conversations'], (items) =>
    items?.filter((item) => item.id !== conversationId || isNew(item.messages?.[0]?.createdAt)));
  client.setQueryData<Array<{ createdAt?: string }>>(messagesKey, (items) =>
    items?.filter((item) => isNew(item.createdAt)));
  client.setQueryData<Notification[]>(['notifications'], (items) =>
    items?.filter((item) => item.type !== 'MESSAGE' || item.entityId !== conversationId || isNew(item.createdAt)));
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] === 'chat-photo' && queryKey[2] === conversationId });

  for (const queryKey of [['conversations'], messagesKey, ['notifications']]) void client.invalidateQueries({ queryKey });
}
