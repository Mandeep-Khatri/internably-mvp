import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { isAxiosError } from 'axios';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ViewToken } from 'react-native';
import { colors, LinkedText, radius, spacing, splitLinkedText } from '@internably/ui/src';
import { api } from '@/api/client';
import { gifApiKey } from '@/api/chat-gifs';
import { chatPhotoSendError, chooseChatPhoto, sendChatPhoto, takeChatPhoto, type ChatPhotoDraft } from '@/api/chat-photos';
import { ResourcesApi } from '@/api/resources';
import ReportModal from '../shared/ReportModal';
import ScreenContainer from '../shared/ScreenContainer';
import ProfileAvatarLink from '../shared/ProfileAvatarLink';
import { ReactionCounts, ReactionPopup, setReaction, type ReactionKind, type ReactionPickerAnchor, type ReactionSummary } from '../shared/Reactions';
import { useLiveMessages } from './LiveMessages';
import { useChatTyping } from './useChatTyping';
import ChatPhotoBubble from './ChatPhotoBubble';
import ChatGroupAvatar from './ChatGroupAvatar';
import ChatGifPicker from './ChatGifPicker';
import { ChatGifBubble } from './ChatGifMedia';
import MessageActionsModal from './MessageActionsModal';
import MessageReadStatus from './MessageReadStatus';
import { clearChatCaches } from './chat-history';
import { groupReadersByMessage, newestVisibleIncoming, outgoingReceipt, senderId } from './chat-read-receipts';
import { discardGroup, groupChatName, groupTypingLabel } from './messaging-display';

type ChatUser = {
  id?: string;
  username?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    avatarUrl?: string | null;
  } | null;
};

type ChatMessage = Partial<ReactionSummary> & {
  id: string;
  type?: 'TEXT' | 'POST_SHARE' | 'PHOTO' | 'GIF';
  gifId?: string | null;
  content: string;
  createdAt?: string;
  editedAt?: string | null;
  senderId?: string;
  sender?: ChatUser | null;
  sharedPost?: {
    id: string;
    content: string;
    imageUrl?: string | null;
    author?: ChatUser | null;
  } | null;
};

const AVATAR_SIZE = 30;
const READ_AVATAR_SIZE = 17;
const ANCHOR = { minIndexForVisible: 0, autoscrollToTopThreshold: 64 };
const DESTRUCTIVE = '#B42318';

function displayName(user?: ChatUser | null) {
  const first = user?.profile?.firstName?.trim() ?? '';
  const last = user?.profile?.lastName?.trim() ?? '';
  return [first, last].filter(Boolean).join(' ') || user?.username?.trim();
}

function readDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const conversationId = typeof id === 'string' ? id : '';
  return <ChatThread key={conversationId} conversationId={conversationId} />;
}

function ChatThread({ conversationId }: { conversationId: string }) {
  const [content, setContent] = useState('');
  const [photo, setPhoto] = useState<ChatPhotoDraft>();
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const [photoOptionsOpen, setPhotoOptionsOpen] = useState(false);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState<ChatMessage>();
  const [reactionPicker, setReactionPicker] = useState<{ messageId: string; anchor: ReactionPickerAnchor }>();
  const [headerHeight, setHeaderHeight] = useState(56);
  const [reportTarget, setReportTarget] = useState<{ type: 'user'; id: string; label?: string } | null>(null);
  const [visiblePhotos, setVisiblePhotos] = useState<Set<string>>(() => new Set());
  const [visibleGifs, setVisibleGifs] = useState<Set<string>>(() => new Set());
  const [visibleMessageIds, setVisibleMessageIds] = useState<Set<string>>(() => new Set());
  const lastMarkedReadAt = useRef(Number.NEGATIVE_INFINITY);
  const viewabilityPairs = useRef([
    {
      viewabilityConfig: { itemVisiblePercentThreshold: 2 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<ChatMessage>[] }) => {
        setVisiblePhotos(new Set(viewableItems.filter(({ item }) => item.type === 'PHOTO').map(({ item }) => item.id)));
        setVisibleGifs(new Set(viewableItems.filter(({ item }) => item.type === 'GIF').map(({ item }) => item.id)));
      },
    },
    {
      // Fully visible bubbles or tall messages covering half the screen count as seen.
      viewabilityConfig: { viewAreaCoveragePercentThreshold: 50, minimumViewTime: 250 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<ChatMessage>[] }) => {
        setVisibleMessageIds(new Set(viewableItems.map(({ item }) => item.id)));
      },
    },
  ]).current;
  const focused = useIsFocused();
  const { foreground } = useLiveMessages();
  const visible = focused && foreground;
  const { typingUserIds, updateTyping, stopTyping } = useChatTyping(conversationId, visible);
  const list = useRef<FlatList<ChatMessage>>(null);
  const messageBubbles = useRef(new Map<string, View>());
  const qc = useQueryClient();
  const queryKey = ['messages', conversationId];
  const me = useQuery<{ id: string }>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const meId = me.data?.id;
  const conversations = useQuery({ queryKey: ['conversations'], queryFn: ResourcesApi.conversations });
  const conversation = useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: ({ signal }) => ResourcesApi.conversation(conversationId, signal),
    enabled: Boolean(conversationId && meId),
    retry: false,
    refetchOnMount: 'always',
  });
  const query = useQuery<ChatMessage[]>({
    queryKey,
    queryFn: async ({ signal }) => (await api.get('/conversations/' + conversationId + '/messages', { signal })).data,
    enabled: !!conversationId,
    refetchOnMount: 'always',
  });
  const { mutate: markRead } = useMutation({
    mutationFn: ({ threadId, messageId }: { threadId: string; messageId: string; sentAt: number }) =>
      ResourcesApi.markConversationRead(threadId, messageId),
    onSuccess: (_, { sentAt }) => {
      lastMarkedReadAt.current = Math.max(sentAt, lastMarkedReadAt.current);
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    retry: 1,
  });

  const sendMutation = useMutation({
    mutationFn: async ({ text, attachment }: { text: string; attachment?: ChatPhotoDraft }) =>
      attachment ? sendChatPhoto<ChatMessage>(conversationId, text, attachment)
        : (await api.post<ChatMessage>('/conversations/' + conversationId + '/messages', { content: text })).data,
    onSuccess: (message, { text, attachment }) => {
      setContent((draft) => draft.trim() === text ? '' : draft);
      if (attachment) setPhoto((draft) => draft === attachment ? undefined : draft);
      appendSentMessage(message);
    },
  });

  const sendGif = useMutation({
    mutationFn: async (gifId: string) => (await api.post<ChatMessage>(`/conversations/${conversationId}/gif-messages`, { gifId })).data,
    onSuccess: (message) => {
      setGifPickerOpen(false);
      appendSentMessage(message);
    },
  });

  function appendSentMessage(message: ChatMessage) {
    qc.setQueryData<ChatMessage[]>(queryKey, (current = []) => {
      if (current.some((entry) => entry.id === message.id)) return current;
      return [...current, message];
    });
    list.current?.scrollToOffset({ offset: 0, animated: true });
    refreshMessages();
  }

  const deleteMutation = useMutation({
    mutationFn: () => ResourcesApi.deleteChat(conversationId),
    onSuccess: async ({ clearedAt }) => {
      await clearChatCaches(qc, { conversationId, clearedAt });
      router.dismissTo('/(tabs)/messages');
    },
    onError: () => Alert.alert('Couldn’t confirm the deletion', 'Please try again.'),
  });

  const editMessage = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => ResourcesApi.editMessage(conversationId, id, text),
    onSuccess: (updated) => {
      qc.setQueryData<ChatMessage[]>(queryKey, (current) =>
        current?.map((message) => message.id === updated.id ? { ...message, ...updated } : message));
      setSelectedMessage(undefined);
    },
    onSettled: refreshMessages,
  });

  const deleteMessage = useMutation({
    mutationFn: (id: string) => ResourcesApi.deleteMessage(conversationId, id),
    onSuccess: (_, id) => {
      qc.setQueryData<ChatMessage[]>(queryKey, (current) => current?.filter((message) => message.id !== id));
      setSelectedMessage(undefined);
    },
    onSettled: refreshMessages,
  });
  const reactToMessage = useMutation({
    mutationFn: ({ messageId, kind }: { messageId: string; kind: ReactionKind | null }) =>
      setReaction(`/conversations/${conversationId}/messages/${messageId}/reaction`, kind),
    onSuccess: (summary, { messageId }) => {
      qc.setQueryData<ChatMessage[]>(queryKey, (current) =>
        current?.map((message) => message.id === messageId ? { ...message, ...summary } : message));
    },
    onError: () => Alert.alert('Couldn’t update reaction', 'Please try again.'),
  });
  const messageActionPending = editMessage.isPending || deleteMessage.isPending;

  useEffect(() => {
    if (!optionsOpen && !photoOptionsOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setOptionsOpen(false);
      setPhotoOptionsOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [optionsOpen, photoOptionsOpen]);

  // The API is oldest-first. Offset zero of the inverted list is the latest message at the bottom.
  const newestFirst = useMemo(() => [...(query.data ?? [])].reverse(), [query.data]);
  const viewedIncoming = newestVisibleIncoming(newestFirst, meId, visibleMessageIds);
  const viewedId = viewedIncoming?.id;
  const viewedAt = viewedIncoming?.createdAt;
  const reactionMessage = reactionPicker && query.data?.find((message) => message.id === reactionPicker.messageId);
  const canMarkRead = visible && !gifPickerOpen && !optionsOpen && !selectedMessage && !reactionMessage && !reportTarget && !pickingPhoto && !deleteMutation.isPending;
  useEffect(() => {
    const sentAt = viewedAt ? Date.parse(viewedAt) : NaN;
    if (canMarkRead && conversationId && viewedId && sentAt > lastMarkedReadAt.current) {
      markRead({ threadId: conversationId, messageId: viewedId, sentAt });
    }
  }, [canMarkRead, conversationId, markRead, viewedAt, viewedId]);
  const summary = conversation.data ?? conversations.data?.find((item) => item.id === conversationId);
  const isGroup = summary?.kind === 'GROUP';
  const groupMembers = isGroup ? summary.members : undefined;
  const groupReaders = useMemo(() => groupReadersByMessage(newestFirst, groupMembers, meId), [newestFirst, groupMembers, meId]);
  const lostGroupAccess = isGroup && isAxiosError(conversation.error) && conversation.error.response?.status === 404;
  useEffect(() => {
    if (!focused || !lostGroupAccess) return;
    Keyboard.dismiss();
    router.dismissTo('/(tabs)/messages');
    void discardGroup(qc, conversationId);
  }, [conversationId, focused, lostGroupAccess, qc]);
  const waitingForGroup = isGroup && (summary.members?.length ?? 0) < 2;
  const peer = meId && !isGroup
    ? summary?.members
        ?.find(({ user }) => user?.id && user.id !== meId)?.user
      ?? newestFirst.find((message) => senderId(message) && senderId(message) !== meId)?.sender
    : undefined;
  const peerId = peer?.id;
  const peerName = displayName(peer);
  const groupTypists = typingUserIds.map((id) => id === meId ? undefined : displayName(
    groupMembers?.find(({ user }) => user?.id === id)?.user,
  )).filter((name): name is string => Boolean(name));
  const typingLabel = isGroup
    ? groupTypingLabel(groupTypists)
    : typingUserIds.length ? (peerName ? `${peerName} is typing…` : 'Typing…') : undefined;
  const title = isGroup ? groupChatName(summary, meId) : peerName || 'Conversation';
  const loading = !!conversationId && (me.isPending || query.isPending);
  const unavailable = !conversationId || me.isError || query.isError;
  const trimmed = content.trim();
  const composerReady = Boolean(conversationId && meId && query.data && !deleteMutation.isPending && !waitingForGroup && !lostGroupAccess);
  const supportsPhotos = summary?.photoMessagesEnabled === true;
  const supportsGifs = Boolean(gifApiKey && summary?.gifMessagesEnabled);
  useEffect(() => {
    if (!composerReady || !supportsGifs) setGifPickerOpen(false);
  }, [composerReady, supportsGifs]);
  const supportsMessageActions = summary?.messageActionsEnabled === true;
  const sending = sendMutation.isPending || sendGif.isPending;
  const canDelete = summary?.chatActionsEnabled === true && !deleteMutation.isPending && !sending && !pickingPhoto;
  const showOptions = summary?.chatActionsEnabled === true || Boolean(peerId);
  const mediaReady = composerReady && !pickingPhoto && !sending;
  const canSend = mediaReady && (photo ? supportsPhotos : !!trimmed);
  const canPickPhoto = supportsPhotos && mediaReady;
  const canPickGif = supportsGifs && mediaReady;
  const sendError = sendMutation.isError
    ? (sendMutation.variables?.attachment ? chatPhotoSendError(sendMutation.error) : 'Message wasn’t sent. Try again.')
    : '';

  function refreshMessages() {
    void qc.invalidateQueries({ queryKey });
    void qc.invalidateQueries({ queryKey: ['conversations'] });
  }

  function openMessageActions(message: ChatMessage) {
    stopTyping();
    Keyboard.dismiss();
    setPhotoOptionsOpen(false);
    editMessage.reset();
    deleteMessage.reset();
    setSelectedMessage(message);
  }

  function openReactionPicker(messageId: string, mine: boolean) {
    messageBubbles.current.get(messageId)?.measureInWindow((left, top, width, height) => {
      if (width > 0 && height > 0) {
        setReactionPicker({
          messageId,
          anchor: { left, top, bottom: top + height, right: mine ? left + width : undefined },
        });
      }
    });
  }

  async function pickPhoto(source: 'camera' | 'library') {
    if (!canPickPhoto) return;
    setPhotoOptionsOpen(false);
    setPickingPhoto(true);
    setPickerError('');
    sendMutation.reset();
    stopTyping();
    Keyboard.dismiss();
    try {
      const selected = await (source === 'camera' ? takeChatPhoto() : chooseChatPhoto());
      if (selected) setPhoto(selected);
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : 'Couldn’t add that photo. Try again.');
    } finally {
      setPickingPhoto(false);
    }
  }

  function confirmDelete() {
    setOptionsOpen(false);
    Alert.alert(
      'Delete this chat?',
      'This removes the conversation and its history from your Messages. It won’t delete the other person’s copy.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete Chat', style: 'destructive', onPress: () => { stopTyping(); deleteMutation.mutate(); } },
      ],
    );
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={[styles.header, optionsOpen && styles.headerAboveOptions]} onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}>
        <Pressable style={styles.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" hitSlop={6}>
          <Feather name="arrow-left" color={colors.text} size={22} />
        </Pressable>
        {isGroup ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}, group info`}
            style={styles.groupHeader}
            onPress={() => {
              Keyboard.dismiss();
              router.push({ pathname: '/messages/group-info/[id]', params: { id: conversationId } });
            }}
          >
            <ChatGroupAvatar id={conversationId} viewerId={meId} photoId={summary.photoId} size={34} />
            <Text numberOfLines={1} style={styles.headerTitle}>{title}</Text>
            <Feather name="chevron-right" size={17} color={colors.muted} />
          </Pressable>
        ) : (
          <>
            {!!(peerId || peerName) && (
              <ProfileAvatarLink userId={peerId} name={peerName || 'Member'} uri={peer?.profile?.avatarUrl} size={34} />
            )}
            <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>{title}</Text>
          </>
        )}
        {showOptions && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Chat options"
            accessibilityState={{ expanded: optionsOpen, disabled: deleteMutation.isPending }}
            disabled={deleteMutation.isPending}
            onPress={() => { Keyboard.dismiss(); setPhotoOptionsOpen(false); setOptionsOpen((open) => !open); }}
            style={styles.back}
          >
            {deleteMutation.isPending ? <ActivityIndicator color={colors.primary} /> : <Feather name="more-horizontal" color={colors.text} size={23} />}
          </Pressable>
        )}
      </View>

      {meId && !lostGroupAccess && newestFirst.length > 0 ? (
        <FlatList
          key={conversationId}
          ref={list}
          style={styles.thread}
          data={newestFirst}
          inverted
          maintainVisibleContentPosition={ANCHOR}
          viewabilityConfigCallbackPairs={viewabilityPairs}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          alwaysBounceVertical
          renderItem={({ item, index }) => {
            const authorId = senderId(item);
            const mine = Boolean(meId && authorId === meId);
            const showReactions = () => openReactionPicker(item.id, mine);
            const tapToReact = item.type !== 'PHOTO' && !(item.type === 'POST_SHARE' && item.sharedPost);
            const caption = item.type === 'POST_SHARE' || item.type === 'GIF' ? '' : item.content;
            const parts = caption ? splitLinkedText(caption) : [];
            const hasLinks = parts.some(({ url }) => Boolean(url));
            const tapBubbleToReact = tapToReact && !hasLinks;
            const captionStyle = item.type === 'PHOTO' ? [styles.body, styles.photoCaption] : styles.body;
            const messageText = hasLinks ? (
              <LinkedText
                parts={parts}
                style={captionStyle}
                linkStyle={styles.messageLink}
                onPressText={tapToReact ? showReactions : undefined}
                onLongPress={showReactions}
              />
            ) : caption ? <Text style={captionStyle}>{caption}</Text> : null;
            const date = readDate(item.createdAt);
            const older = newestFirst[index + 1];
            const olderDate = readDate(older?.createdAt);
            const showDay = date && date.toDateString() !== olderDate?.toDateString();
            const firstInGroup = !older || showDay || authorId !== senderId(older);
            const name = displayName(item.sender) || peerName || 'Member';
            const sharedPost = item.sharedPost;
            const receipt = mine && !isGroup ? outgoingReceipt(item.createdAt, conversation.data?.peerLastReadAt) : undefined;
            const readers = groupReaders.get(item.id);
            return (
              <View>
                {!!showDay && (
                  <View style={styles.dayRow}>
                    <View style={styles.divider} />
                    <Text style={styles.day}>{date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</Text>
                    <View style={styles.divider} />
                  </View>
                )}
                <View style={[styles.messageRow, mine ? styles.outgoingRow : styles.incomingRow]}>
                  {!mine && (
                    <View style={styles.avatarSlot}>
                      {firstInGroup && (
                        <ProfileAvatarLink userId={authorId} name={name} uri={item.sender?.profile?.avatarUrl} size={AVATAR_SIZE} />
                      )}
                    </View>
                  )}
                  <View style={[styles.messageCol, mine ? styles.outgoingCol : styles.incomingCol]}>
                    {isGroup && !mine && firstInGroup && <Text style={styles.groupSender}>{name}</Text>}
                    <Pressable
                      ref={(bubble) => {
                        if (bubble) messageBubbles.current.set(item.id, bubble);
                        else messageBubbles.current.delete(item.id);
                      }}
                      collapsable={false}
                      style={[styles.bubble, mine ? styles.outgoingBubble : styles.incomingBubble, item.type === 'POST_SHARE' && styles.shareBubble]}
                      accessible={hasLinks ? false : undefined}
                      accessibilityRole={tapBubbleToReact ? 'button' : undefined}
                      accessibilityHint={tapBubbleToReact ? 'Choose a reaction' : undefined}
                      onPress={tapBubbleToReact ? showReactions : undefined}
                      onLongPress={showReactions}
                    >
                      {item.type === 'POST_SHARE' ? (
                        sharedPost ? (
                          <Pressable
                            style={styles.sharedPost}
                            onPress={() => router.push('/posts/' + sharedPost.id)}
                            onLongPress={showReactions}
                            accessibilityRole="button"
                            accessibilityLabel="Open shared post"
                            accessibilityActions={[{ name: 'longpress', label: 'Choose a reaction' }]}
                            onAccessibilityAction={showReactions}
                          >
                            {!!sharedPost.imageUrl && (
                              <Image source={{ uri: sharedPost.imageUrl }} style={styles.sharedPostImage} />
                            )}
                            <Text style={styles.sharedPostLabel}>Shared post</Text>
                            <Text style={styles.sharedPostAuthor} numberOfLines={1}>{displayName(sharedPost.author) || 'Internably Member'}</Text>
                            <Text style={styles.sharedPostContent} numberOfLines={3}>{sharedPost.content}</Text>
                          </Pressable>
                        ) : (
                          <View style={styles.sharedPost}>
                            <Text style={styles.sharedPostAuthor}>Post unavailable</Text>
                            <Text style={styles.sharedPostContent}>This post may have been deleted.</Text>
                          </View>
                        )
                      ) : item.type === 'PHOTO' ? (
                        <>
                          <ChatPhotoBubble viewerId={meId} threadId={conversationId} messageId={item.id} visible={visible && visiblePhotos.has(item.id)} onLongPress={showReactions} />
                          {messageText}
                        </>
                      ) : item.type === 'GIF' ? (
                        <ChatGifBubble
                          key={item.gifId}
                          gifId={item.gifId}
                          visible={visible && visibleGifs.has(item.id)}
                          onLongPress={showReactions}
                        />
                      ) : messageText}
                      <ReactionCounts summary={item} inBubble />
                    </Pressable>
                    <View style={styles.messageMeta}>
                      {!!date && (
                        <Text style={styles.time}>
                          {date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                          {!!item.editedAt && ' · Edited'}
                        </Text>
                      )}
                      {receipt && <MessageReadStatus status={receipt} />}
                      <Pressable accessibilityRole="button" accessibilityLabel="Message options" hitSlop={8} onPress={() => openMessageActions(item)}>
                        <Feather name="more-horizontal" size={16} color={colors.muted} />
                      </Pressable>
                    </View>
                    {!!readers?.length && (
                      <View style={[styles.seenAvatars, mine && styles.outgoingSeenAvatars]}>
                        {readers.map(({ user }) => (
                          <ProfileAvatarLink
                            key={user?.id}
                            userId={user?.id}
                            name={displayName(user) || 'Member'}
                            uri={user?.profile?.avatarUrl}
                            size={READ_AVATAR_SIZE}
                          />
                        ))}
                      </View>
                    )}
                  </View>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <ScrollView
          style={styles.thread}
          contentContainerStyle={styles.empty}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          alwaysBounceVertical
        >
          {loading ? <ActivityIndicator color={colors.primary} /> : (
            <>
              <Feather name="message-circle" size={24} color={colors.muted} />
              <Text style={styles.emptyText}>{unavailable ? 'Couldn’t load this conversation.'
                : waitingForGroup ? 'Waiting for someone to join the group.' : 'Say hello to start the conversation.'}</Text>
              {unavailable && !!conversationId && (
                <Pressable accessibilityRole="button" onPress={() => { void me.refetch(); void query.refetch(); }} hitSlop={8}>
                  <Text style={styles.retry}>Try again</Text>
                </Pressable>
              )}
            </>
          )}
        </ScrollView>
      )}

      <View style={styles.footer}>
        {!!typingLabel && (
          <Text accessibilityLiveRegion="polite" style={styles.typing} numberOfLines={1}>
            {typingLabel}
          </Text>
        )}
        {!!(pickerError || sendError) && <Text accessibilityLiveRegion="polite" style={styles.sendError}>{pickerError || sendError}</Text>}
        {!!photo && (
          <View style={styles.attachment}>
            <Image accessibilityLabel="Selected photo preview" source={{ uri: photo.uri }} resizeMode="contain" style={styles.attachmentImage} />
            <Text style={styles.attachmentLabel}>{sendMutation.isPending ? 'Sending photo…' : 'Photo selected'}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove selected photo"
              disabled={sendMutation.isPending || pickingPhoto}
              onPress={() => { setPhoto(undefined); setPickerError(''); sendMutation.reset(); }}
              style={styles.removePhoto}
            >
              <Feather name="x" size={20} color={colors.text} />
            </Pressable>
          </View>
        )}
        {photoOptionsOpen && canPickPhoto && (
          <View style={styles.photoOptions}>
            <Pressable accessibilityRole="button" onPress={() => { void pickPhoto('camera'); }} style={styles.photoOption}>
              <Feather name="camera" size={19} color={colors.primary} />
              <Text style={styles.photoOptionLabel}>Take Photo</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => { void pickPhoto('library'); }} style={styles.photoOption}>
              <Feather name="image" size={19} color={colors.primary} />
              <Text style={styles.photoOptionLabel}>Photo Library</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.composer}>
          {supportsPhotos && <Pressable
            accessibilityRole="button"
            accessibilityLabel={photoOptionsOpen ? 'Close photo options' : 'Add photo'}
            accessibilityState={{ disabled: !canPickPhoto, busy: pickingPhoto, expanded: photoOptionsOpen }}
            disabled={!canPickPhoto}
            onPress={() => {
              stopTyping();
              Keyboard.dismiss();
              setPhotoOptionsOpen((open) => !open);
            }}
            style={({ pressed }) => [styles.addPhoto, !canPickPhoto && styles.sendDisabled, pressed && styles.sendPressed]}
          >
            {pickingPhoto ? <ActivityIndicator size="small" color={colors.primary} /> : (
              <Feather name={photoOptionsOpen ? 'x' : 'plus'} size={23} color={canPickPhoto ? colors.primary : colors.muted} />
            )}
          </Pressable>}
          {supportsGifs && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Browse GIFs"
              disabled={!canPickGif}
              style={({ pressed }) => [styles.addPhoto, !canPickGif && styles.sendDisabled, pressed && styles.sendPressed]}
              onPress={() => {
                stopTyping();
                Keyboard.dismiss();
                setPhotoOptionsOpen(false);
                sendGif.reset();
                setGifPickerOpen(true);
              }}
            >
              <Text style={styles.gifButtonText}>GIF</Text>
            </Pressable>
          )}
          <TextInput
            value={content}
            onChangeText={(text) => {
              setContent(text);
              updateTyping(Boolean(text.trim()));
            }}
            onBlur={stopTyping}
            accessibilityLabel={photo ? 'Write a photo caption' : 'Write a message'}
            placeholder={photo ? 'Add a caption…' : 'Write a message…'}
            placeholderTextColor={colors.muted}
            editable={composerReady}
            style={styles.input}
            maxLength={4000}
            multiline
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendMutation.isPending ? 'Sending message' : photo ? 'Send photo' : 'Send message'}
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={() => {
              if (canSend) {
                stopTyping();
                setPhotoOptionsOpen(false);
                setPickerError('');
                sendMutation.mutate({ text: trimmed, attachment: photo });
              }
            }}
            style={({ pressed }) => [styles.send, !canSend && styles.sendDisabled, pressed && styles.sendPressed]}
          >
            {sendMutation.isPending ? <ActivityIndicator size="small" color={colors.primary} /> : (
              <Feather name="arrow-up" size={21} color={canSend ? colors.surface : colors.muted} />
            )}
          </Pressable>
        </View>
      </View>
      {showOptions && optionsOpen && (
        <>
          <Pressable accessible={false} style={styles.optionsBackdrop} onPress={() => setOptionsOpen(false)} />
          <View style={[styles.optionsMenu, { top: headerHeight - 4 }]}>
            {summary?.chatActionsEnabled === true && (
              <Pressable accessibilityRole="button" disabled={!canDelete} accessibilityState={{ disabled: !canDelete }} onPress={confirmDelete} style={styles.optionsRow}>
                <Feather name="trash-2" size={18} color={canDelete ? DESTRUCTIVE : colors.muted} />
                <Text style={[styles.optionsLabel, canDelete ? styles.deleteLabel : styles.disabledLabel]}>Delete Chat</Text>
              </Pressable>
            )}
            {!!peerId && (
              <Pressable accessibilityRole="button" onPress={() => { setOptionsOpen(false); setReportTarget({ type: 'user', id: peerId, label: peerName }); }} style={styles.optionsRow}>
                <Feather name="flag" size={18} color={colors.text} />
                <Text style={styles.optionsLabel}>Report</Text>
              </Pressable>
            )}
          </View>
        </>
      )}
      <ReportModal visible={reportTarget !== null} target={reportTarget} onClose={() => setReportTarget(null)} />
      {gifPickerOpen && composerReady && supportsGifs && (
        <ChatGifPicker
          sending={sendGif.isPending}
          sendFailed={sendGif.isError}
          onSend={(id) => { if (canPickGif) sendGif.mutate(id); }}
          onClose={() => setGifPickerOpen(false)}
        />
      )}
      {reactionPicker && reactionMessage && (
        <ReactionPopup
          anchor={reactionPicker.anchor}
          selected={reactionMessage.myReaction}
          disabled={reactToMessage.isPending}
          onSelect={(kind) => {
            setReactionPicker(undefined);
            reactToMessage.mutate({ messageId: reactionMessage.id, kind });
          }}
          onClose={() => setReactionPicker(undefined)}
        />
      )}
      {selectedMessage && (
        <MessageActionsModal
          key={selectedMessage.id}
          initialContent={selectedMessage.content}
          canEdit={supportsMessageActions && senderId(selectedMessage) === meId && (selectedMessage.type == null || selectedMessage.type === 'TEXT')}
          canDelete={supportsMessageActions && senderId(selectedMessage) === meId}
          busy={messageActionPending}
          failed={editMessage.isError || deleteMessage.isError}
          onSave={(text) => editMessage.mutate({ id: selectedMessage.id, text })}
          onDelete={() => deleteMessage.mutate(selectedMessage.id)}
          onClose={() => { if (!messageActionPending) setSelectedMessage(undefined); }}
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  groupHeader: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  headerAboveOptions: { zIndex: 3, elevation: 3 },
  optionsBackdrop: { ...StyleSheet.absoluteFill, zIndex: 2, elevation: 2 },
  optionsMenu: {
    position: 'absolute', right: spacing.sm, zIndex: 4, minWidth: 170, padding: spacing.xs,
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md,
    elevation: 5, shadowColor: '#000000', shadowOpacity: 0.15, shadowOffset: { width: 0, height: 3 }, shadowRadius: 9,
  },
  optionsRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm },
  optionsLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
  deleteLabel: { color: DESTRUCTIVE },
  disabledLabel: { color: colors.muted },
  thread: { flex: 1, backgroundColor: colors.card },
  listContent: { flexGrow: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.md },
  divider: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  day: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  messageRow: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start', marginBottom: spacing.sm },
  incomingRow: { justifyContent: 'flex-start' },
  outgoingRow: { justifyContent: 'flex-end' },
  avatarSlot: { width: AVATAR_SIZE, paddingTop: 2 },
  messageCol: { maxWidth: '80%', minWidth: 0, flexShrink: 1 },
  incomingCol: { alignItems: 'flex-start' },
  outgoingCol: { alignItems: 'flex-end' },
  groupSender: { color: colors.muted, fontSize: 12, marginStart: spacing.xs, marginBottom: spacing.xs },
  bubble: { maxWidth: '100%', borderRadius: 17, paddingHorizontal: 13, paddingVertical: 9 },
  incomingBubble: { backgroundColor: '#F0EDE5', borderTopLeftRadius: 6 },
  outgoingBubble: { backgroundColor: '#DDEFD8', borderTopRightRadius: 6 },
  shareBubble: { paddingHorizontal: 4, paddingVertical: 4 },
  body: { color: '#1F2420', fontSize: 15, lineHeight: 21 },
  messageLink: { color: '#174E9D' },
  photoCaption: { marginTop: spacing.xs },
  gifButtonText: { color: colors.primary, fontSize: 12, fontWeight: '800' },
  messageMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, marginTop: 3 },
  seenAvatars: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, paddingHorizontal: 3, marginTop: 3 },
  outgoingSeenAvatars: { justifyContent: 'flex-end' },
  time: { color: colors.muted, fontSize: 11, lineHeight: 15, marginHorizontal: 3 },
  sharedPost: { padding: spacing.sm, width: 208, maxWidth: '100%', overflow: 'hidden' },
  sharedPostImage: { width: '100%', height: 106, borderRadius: 6, marginBottom: spacing.xs, backgroundColor: colors.background },
  sharedPostLabel: { color: colors.primary, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  sharedPostAuthor: { color: colors.text, fontSize: 14, lineHeight: 19, fontWeight: '700', marginTop: 2 },
  sharedPostContent: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 3 },
  empty: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.md, gap: spacing.xs },
  emptyText: { color: colors.muted, fontSize: 14, textAlign: 'center' },
  retry: { color: colors.primary, fontSize: 14, fontWeight: '600', marginTop: spacing.sm },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  typing: { color: colors.muted, fontSize: 13, paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  composer: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  attachment: { marginHorizontal: spacing.md, marginTop: spacing.xs, padding: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.background, borderRadius: radius.sm },
  attachmentImage: { width: 60, height: 56, borderRadius: radius.sm, backgroundColor: colors.card },
  attachmentLabel: { flex: 1, color: colors.text, fontSize: 13 },
  removePhoto: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  photoOptions: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  photoOption: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, padding: spacing.xs, backgroundColor: colors.background, borderRadius: radius.md },
  photoOptionLabel: { flexShrink: 1, color: colors.text, fontSize: 14, fontWeight: '600' },
  addPhoto: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5F1E2' },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 108,
    borderRadius: radius.lg,
    backgroundColor: '#F0EDE5',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
  },
  send: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  sendDisabled: { backgroundColor: '#E9E5DD' },
  sendPressed: { opacity: 0.8 },
  sendError: { color: '#A12F2F', fontSize: 13, paddingTop: spacing.xs, paddingHorizontal: spacing.md },
});
