import { api } from './client';
import type { MentionTag } from '@internably/ui/src';
import type { ReactionSummary } from '../screens/shared/Reactions';

export const incomingConnectionRequestsKey = ['connection-requests', 'incoming'] as const;
export const memberReportStatusKey = (viewerId: string | undefined, memberId: string) =>
  ['member-report-status', viewerId, memberId] as const;

type ConversationUser = {
  id: string;
  username?: string | null;
  profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null;
};

export type ConversationSummary = {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  kind?: 'DIRECT' | 'GROUP';
  title?: string | null;
  photoId?: string | null;
  muted?: boolean;
  hasUnread?: boolean;
  photoMessagesEnabled?: boolean;
  gifMessagesEnabled?: boolean;
  replyMessagesEnabled?: boolean;
  chatActionsEnabled?: boolean;
  messageActionsEnabled?: boolean;
  reactionDetailsEnabled?: boolean;
  peerLastReadAt?: string | null;
  members?: Array<{ user?: ConversationUser; joinedAt?: string; lastReadAt?: string | null }>;
  messages?: Array<{
    content?: string | null;
    createdAt?: string;
    type?: 'TEXT' | 'POST_SHARE' | 'PHOTO' | 'GIF';
    sender?: ConversationUser | null;
  }>;
};

export type ProfilePeer = {
  id: string;
  username?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    headline?: string | null;
    avatarUrl?: string | null;
    major?: string | null;
    school?: { name?: string | null } | null;
    company?: { name?: string | null } | null;
  } | null;
};

export type MessageRecipient = ProfilePeer & { isPeer: boolean };

export type EditablePost = {
  id: string;
  content: string;
  imageUrl?: string | null;
  groupId?: string | null;
  mentions?: MentionTag[];
};

export type PostSummary = EditablePost & Partial<ReactionSummary> & {
  createdAt?: string;
  authorId?: string;
  author?: Partial<ProfilePeer>;
  likedByMe?: boolean;
  _count?: { likes?: number; comments?: number };
};

export type MyPostsPage = { items: PostSummary[]; nextCursor: string | null };

export type ChatGroupInfo = {
  id: string;
  title: string | null;
  photoId?: string | null;
  muted?: boolean;
  adminId: string | null;
  canManage: boolean;
  members: ProfilePeer[];
  invitations: ProfilePeer[];
  availableSlots: number;
};

export type DirectComposeResult =
  | { status: 'CHAT'; conversationId: string }
  | { status: 'REQUEST_REQUIRED' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'UNAVAILABLE' };

export type MessageRequest = { id: string; createdAt: string; sender: ProfilePeer } & (
  | { kind: 'DIRECT'; content: string }
  | { kind: 'GROUP'; title: string | null }
);

export type CompanyLogoResource = {
  imageUrl: string;
  sourceUrl: string;
  credit: string | null;
  license: string;
  licenseUrl: string | null;
};

export const ResourcesApi = {
  feed: async () => (await api.get<PostSummary[]>('/posts/feed')).data,
  myPosts: async (after?: string, signal?: AbortSignal) => (
    await api.get<MyPostsPage>('/posts/mine', { params: { after }, signal })
  ).data,
  postMentionStudents: async (q: string, groupId?: string | null, signal?: AbortSignal) => (
    await api.get<Array<ProfilePeer & { username: string }>>('/posts/mention-students', {
      params: { q, groupId: groupId ?? undefined }, signal,
    })
  ).data,
  groups: async () => (await api.get('/groups')).data,
  connections: async () => (await api.get('/connections')).data,
  incomingConnectionRequests: async () => (await api.get('/connections/requests/incoming')).data,
  outgoingConnectionRequests: async () => (await api.get('/connections/requests/outgoing')).data,
  requestConnection: async (userId: string) => (await api.post(`/connections/request/${userId}`)).data,
  acceptConnectionRequest: async (requestId: string) =>
    (await api.post(`/connections/accept/${requestId}`)).data,
  declineConnectionRequest: async (requestId: string) =>
    (await api.post(`/connections/decline/${requestId}`)).data,
  withdrawConnectionRequest: async (requestId: string) =>
    (await api.delete(`/connections/requests/outgoing/${encodeURIComponent(requestId)}`)).data,
  removeConnection: async (userId: string) => (await api.delete(`/connections/${userId}`)).data,
  blockUser: async (userId: string, reason: string) =>
    (await api.post(`/connections/block/${userId}`, { reason })).data,
  blockedUsers: async () => (await api.get('/connections/blocked')).data,
  unblockUser: async (userId: string) => (await api.delete(`/connections/block/${userId}`)).data,
  notifications: async () => (await api.get('/notifications')).data,
  conversations: async () => (await api.get<ConversationSummary[]>('/conversations')).data,
  messageRecipients: async (q: string, signal?: AbortSignal, groupId?: string) => (
    await api.get<MessageRecipient[]>('/messaging/recipients', { params: { q, groupId }, signal })
  ).data,
  messageRequests: async () => (await api.get<MessageRequest[]>('/messaging/requests')).data,
  composeDirect: async (peerId: string, content?: string) => (
    await api.post<DirectComposeResult>('/messaging/direct', { peerId, content })
  ).data,
  createChatGroup: async (recipientIds: string[], title: string) => (
    await api.post<{ conversationId: string }>('/messaging/groups', { recipientIds, title })
  ).data,
  chatGroupInfo: async (id: string, signal?: AbortSignal) => (
    await api.get<ChatGroupInfo>(`/messaging/groups/${encodeURIComponent(id)}`, { signal })
  ).data,
  updateChatGroup: async (id: string, body: { title?: string; imageBase64?: string | null }) => (
    await api.patch<Pick<ChatGroupInfo, 'title' | 'photoId'>>(`/messaging/groups/${encodeURIComponent(id)}`, body, { timeout: 30_000 })
  ).data,
  chatGroupPhoto: async (id: string, photoId: string, signal: AbortSignal) => {
    const { data } = await api.get<{ mimeType: string; base64: string }>(
      `/messaging/groups/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`, { signal },
    );
    if (data.mimeType !== 'image/jpeg' && data.mimeType !== 'image/png') throw new Error('Invalid group photo');
    return `data:${data.mimeType};base64,${data.base64}`;
  },
  setChatGroupMuted: async (id: string, muted: boolean) => (
    await api.patch<{ muted: boolean }>(`/messaging/groups/${encodeURIComponent(id)}/notifications`, { muted })
  ).data,
  addGroupMembers: async (id: string, recipientIds: string[]) => (
    await api.post(`/messaging/groups/${encodeURIComponent(id)}/members`, { recipientIds })
  ).data,
  removeGroupMember: async (id: string, memberId: string) => (
    await api.delete(`/messaging/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`)
  ).data,
  leaveChatGroup: async (id: string) => (
    await api.post(`/messaging/groups/${encodeURIComponent(id)}/leave`)
  ).data,
  respondToMessageRequest: async (request: MessageRequest, action: 'accept' | 'decline' | 'block') => (
    await api.post<{ conversationId?: string }>(
      `/messaging/${request.kind === 'DIRECT' ? 'requests' : 'group-invites'}/${encodeURIComponent(request.id)}/respond`,
      { action },
    )
  ).data,
  conversation: async (conversationId: string, signal?: AbortSignal) =>
    (await api.get<ConversationSummary>(`/conversations/${encodeURIComponent(conversationId)}`, { signal })).data,
  deleteChat: async (conversationId: string) =>
    (await api.delete<{ ok: boolean; clearedAt: string }>(`/conversations/${encodeURIComponent(conversationId)}`)).data,
  markConversationRead: async (conversationId: string, messageId: string) =>
    (await api.post(`/conversations/${conversationId}/read`, { messageId })).data,
  createConversation: async (peerId: string) => (await api.post('/conversations', { peerId })).data,
  sendMessage: async (
    conversationId: string,
    payload: { content?: string; sharedPostId?: string },
  ) => (await api.post(`/conversations/${conversationId}/messages`, payload)).data,
  editMessage: async (conversationId: string, messageId: string, content: string) =>
    (await api.patch<{ id: string; content: string; editedAt: string; mentions?: MentionTag[] }>(
      `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`, { content },
    )).data,
  deleteMessage: async (conversationId: string, messageId: string) => {
    await api.delete(`/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`);
  },
  usersMe: async () => (await api.get('/users/me')).data,
  logout: async (refreshToken: string) => (await api.post('/auth/logout', { refreshToken })).data,
  deleteMe: async () => (await api.delete<{ success: boolean; appleRevocationPending?: boolean }>('/users/me')).data,
  userById: async (id: string) => (await api.get(`/users/${id}`)).data,
  companyLogo: async (companyId: string, signal?: AbortSignal) => (
    await api.get<{ logo: CompanyLogoResource | null }>(`/users/companies/${encodeURIComponent(companyId)}/logo`, { signal })
  ).data.logo,
  profilePeers: async (id: string, mutual: boolean, signal?: AbortSignal) => (
    await api.get<ProfilePeer[]>(`/users/${encodeURIComponent(id)}/peers`, { params: { mutual }, signal })
  ).data,
  updateMe: async (payload: Record<string, unknown>) => (await api.patch('/users/me', payload)).data,
  usersSearch: async (q: string, signal?: AbortSignal) => (
    await api.get<ProfilePeer[]>('/users/search', { params: { q }, signal })
  ).data,
  usersSuggestions: async () => (await api.get('/users/suggestions')).data,
  createPost: async (payload: { content: string; imageUrl?: string; groupId?: string }) =>
    (await api.post('/posts', payload)).data,
  updatePost: async (id: string, payload: { content?: string; imageUrl?: string | null }) =>
    (await api.patch<EditablePost>(`/posts/${id}`, payload)).data,
  deletePost: async (id: string) => { await api.delete(`/posts/${id}`); },
  postById: async (id: string) => (await api.get<PostSummary | null>(`/posts/${id}`)).data,
  reportPost: async (id: string, payload: { reason: string; details?: string }) =>
    (await api.post(`/reports/posts/${id}`, payload)).data,
  memberReportStatus: async (id: string, signal?: AbortSignal) =>
    (await api.get<{ reported: boolean }>(`/reports/users/${encodeURIComponent(id)}/status`, { signal })).data,
  reportUser: async (id: string, payload: { reason: string; details?: string }) =>
    (await api.post(`/reports/users/${id}`, payload)).data,
  adminReports: async () => (await api.get('/admin/reports')).data,
  updateReportStatus: async (id: string, status: 'OPEN' | 'REVIEWED' | 'RESOLVED') =>
    (await api.patch(`/admin/reports/${id}/status`, { status })).data,
  submitApplication: async (payload: Record<string, unknown>) => (await api.post('/applications', payload)).data,
  mediaUploadUrl: async (payload: { fileName: string; mimeType: string; kind: string }) =>
    (await api.post('/media/upload-url', payload)).data,
  mediaConfirm: async (payload: { url: string; mimeType: string; kind: string }) =>
    (await api.post('/media/confirm', payload)).data,
};
