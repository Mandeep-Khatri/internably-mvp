import type { ConversationSummary } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';

export type GroupMentionMember = { id: string; username: string; name: string; avatarUrl?: string | null };

export function groupMentionMembers(members: ConversationSummary['members'], viewerId: string): GroupMentionMember[] {
  return (members ?? []).flatMap(({ user }) => {
    if (!user?.id || !user.username || user.id === viewerId) return [];
    return [{
      id: user.id,
      username: user.username,
      name: profileDisplayName(user.profile, user.username),
      avatarUrl: user.profile?.avatarUrl,
    }];
  }).sort((left, right) => left.name.localeCompare(right.name));
}

export function searchGroupMentionMembers(members: GroupMentionMember[], query: string) {
  const term = query.toLowerCase();
  return members.filter(({ name, username }) => name.toLowerCase().includes(term) || username.toLowerCase().includes(term));
}
