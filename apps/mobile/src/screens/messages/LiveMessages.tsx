import { Feather } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router, useGlobalSearchParams, usePathname } from 'expo-router';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { io, type Socket } from 'socket.io-client';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/auth-store';
import ProfileAvatarLink from '../shared/ProfileAvatarLink';
import { clearChatCaches, isChatClearNotice } from './chat-history';
import { readNoticeThread } from './chat-read-receipts';
import { discardGroup, messageRequestsKey } from './messaging-display';

type MessageNotice = {
  conversationId: string;
  messageId: string;
  senderId?: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  type: 'TEXT' | 'POST_SHARE' | 'PHOTO' | 'GIF';
};

const REFRESH_WHEN_DISCONNECTED_MS = 15_000;
const BANNER_MS = 5_000;
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;

function isMessageNotice(value: unknown): value is MessageNotice {
  if (!value || typeof value !== 'object') return false;
  const { conversationId, messageId, senderId, senderName, senderAvatarUrl, type } = value as Partial<MessageNotice>;
  return typeof conversationId === 'string' && idPattern.test(conversationId)
    && typeof messageId === 'string' && messageId.length > 0
    && (senderId === undefined || (typeof senderId === 'string' && idPattern.test(senderId)))
    && typeof senderName === 'string' && (senderAvatarUrl == null || typeof senderAvatarUrl === 'string')
    && (type === 'TEXT' || type === 'POST_SHARE' || type === 'PHOTO' || type === 'GIF');
}

function threadPath(conversationId: string) {
  return '/messages/' + conversationId;
}

const LiveMessagesContext = createContext<{ socket: Socket | null; foreground: boolean }>({
  socket: null, foreground: false,
});

export const useLiveMessages = () => useContext(LiveMessagesContext);
const isForeground = () => AppState.currentState == null || AppState.currentState === 'active';

export default function LiveMessages({ children }: PropsWithChildren) {
  const token = useAuthStore((state) => state.accessToken);
  const qc = useQueryClient();
  const pathname = usePathname();
  const { groupId } = useGlobalSearchParams<{ groupId?: string }>();
  const route = useRef({ pathname, groupId });
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<MessageNotice | null>(null);
  const [connection, setConnection] = useState<{ token: string; socket: Socket } | null>(null);
  const [foreground, setForeground] = useState(isForeground);

  useEffect(() => {
    route.current = { pathname, groupId };
  }, [groupId, pathname]);

  useEffect(() => {
    setNotice(null);
    const origin = api.defaults.baseURL?.match(/^https?:\/\/[^/?#]+/)?.[0];
    if (!token || !origin) {
      setConnection(null);
      return;
    }
    const socket = io(origin + '/messages-live', {
      auth: { token },
      autoConnect: false,
      transports: ['websocket'],
    });
    setConnection({ token, socket });
    const received = new Set<string>();
    let active = isForeground();
    setForeground(active);

    const refresh = (conversationId?: string) => {
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: conversationId ? ['messages', conversationId] : ['messages'] });
    };
    const sync = () => {
      if (!active) return;
      refresh();
      void qc.invalidateQueries({ queryKey: ['conversation'] });
      void qc.invalidateQueries({ queryKey: ['group-info'] });
      void qc.invalidateQueries({ queryKey: ['message-reactions'] });
      void qc.invalidateQueries({ queryKey: messageRequestsKey });
    };

    socket.on('connect', sync);
    socket.on('messaging:requests-changed', () => {
      if (active) sync();
    });
    socket.on('group-membership:ended', (event: unknown) => {
      const id = readNoticeThread(event);
      if (!id) return;
      setNotice((current) => current?.conversationId === id ? null : current);
      const current = route.current;
      if (current.pathname === threadPath(id) || current.pathname === '/messages/group-info/' + id
        || (current.pathname === '/messages/new' && current.groupId === id)) {
        router.dismissTo('/(tabs)/messages');
      }
      void discardGroup(qc, id);
    });
    socket.on('conversation:read', (event: unknown) => {
      if (!active) return;
      const threadId = readNoticeThread(event);
      if (!threadId) return;
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['conversation', threadId] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    });
    socket.on('conversation:cleared', (event: unknown) => {
      if (!active || !isChatClearNotice(event)) return;
      setNotice((current) => current?.conversationId === event.conversationId ? null : current);
      void clearChatCaches(qc, event);
    });
    socket.on('message:changed', (event: unknown) => {
      if (!active) return;
      const threadId = readNoticeThread(event);
      if (threadId) {
        refresh(threadId);
        void qc.invalidateQueries({ queryKey: ['message-reactions', threadId] });
      }
    });
    const receiveMessage = (event: unknown) => {
      if (!active || !isMessageNotice(event) || received.has(event.messageId)) return;
      received.add(event.messageId);
      if (received.size > 100) received.delete(received.values().next().value!);
      refresh(event.conversationId);
      if (route.current.pathname !== threadPath(event.conversationId)) setNotice(event);
    };
    socket.on('message:received', receiveMessage);
    socket.on('group-message:received', receiveMessage);

    const appState = AppState.addEventListener('change', (state) => {
      const wasActive = active;
      active = state === 'active';
      setForeground(active);
      if (active && !wasActive) {
        sync();
        socket.connect();
      } else if (!active && wasActive) {
        socket.disconnect();
        setNotice(null);
      }
    });

    if (active) socket.connect();
    // Catch up if a proxy blocks websockets or after a session expires while idle.
    const fallback = setInterval(() => {
      if (active && !socket.connected) {
        sync();
        if (!socket.active) socket.connect();
      }
    }, REFRESH_WHEN_DISCONNECTED_MS);

    return () => {
      appState.remove();
      clearInterval(fallback);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [qc, token]);

  useEffect(() => {
    if (!notice) return;
    if (pathname === threadPath(notice.conversationId)) {
      setNotice(null);
      return;
    }
    const timer = setTimeout(() => setNotice(null), BANNER_MS);
    return () => clearTimeout(timer);
  }, [notice, pathname]);

  const socket = connection?.token === token ? connection.socket : null;
  const live = useMemo(() => ({ socket, foreground }), [socket, foreground]);
  const action = notice?.type === 'POST_SHARE' ? 'Shared a post with you'
    : notice?.type === 'PHOTO' ? 'Sent you a photo'
    : notice?.type === 'GIF' ? 'Sent you a GIF' : 'Sent you a message';
  return (
    <LiveMessagesContext.Provider value={live}>
      {children}
      {!!token && !!notice && pathname !== threadPath(notice.conversationId) && (
        <View style={[styles.overlay, { top: insets.top + spacing.xs }]}>
          <View style={styles.noticeContent}>
            {!!notice.senderId && (
              <ProfileAvatarLink userId={notice.senderId} name={notice.senderName} uri={notice.senderAvatarUrl}
                size={34} onBeforeOpen={() => setNotice(null)} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={notice.senderName + '. ' + action + '. Open conversation.'}
              accessibilityLiveRegion="polite"
              onPress={() => {
                setNotice(null);
                router.push({ pathname: '/messages/[id]', params: { id: notice.conversationId } });
              }}
              style={styles.open}
            >
              {!notice.senderId && <Avatar name={notice.senderName} uri={notice.senderAvatarUrl} size={34} />}
              <View style={styles.copy}>
                <Text numberOfLines={1} style={styles.title}>{notice.senderName}</Text>
                <Text numberOfLines={1} style={styles.body}>{action}</Text>
              </View>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss message notification" onPress={() => setNotice(null)} style={styles.close}>
            <Feather name="x" size={18} color={colors.muted} />
          </Pressable>
        </View>
      )}
    </LiveMessagesContext.Provider>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 100,
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg,
    elevation: 5, shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 9, shadowOffset: { width: 0, height: 4 },
  },
  noticeContent: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm },
  open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  copy: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  body: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
