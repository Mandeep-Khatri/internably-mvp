import type { QueryClient } from '@tanstack/react-query';
import type { ConversationSummary, ProfilePeer } from '@/api/resources';

export const messageRequestsKey = ['messaging-requests'] as const;
export const groupInfoKey = (id: string) => ['group-info', id] as const;

export async function discardGroup(qc: QueryClient, id: string) {
  const keys = [groupInfoKey(id), ['conversation', id], ['messages', id], ['chat-group-photo', id]];
  await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
  for (const queryKey of keys) qc.removeQueries({ queryKey });
  qc.setQueryData<ConversationSummary[]>(['conversations'], (items) => items?.filter((item) => item.id !== id));
  void qc.invalidateQueries({ queryKey: ['conversations'] });
  void qc.invalidateQueries({ queryKey: ['notifications'] });
}

export function studentName(student?: Pick<ProfilePeer, 'username' | 'profile'> | null) {
  const full = [student?.profile?.firstName, student?.profile?.lastName].map((part) => part?.trim()).filter(Boolean).join(' ');
  return full || student?.username || 'Student';
}

export function groupChatName(group: ConversationSummary, viewerId?: string) {
  return group.title?.trim() || group.members?.filter(({ user }) => user?.id !== viewerId)
    .slice(0, 3).map(({ user }) => studentName(user)).join(', ') || 'Group chat';
}

export function groupTypingLabel(names: readonly string[]) {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length > 1) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are typing…`;
}
