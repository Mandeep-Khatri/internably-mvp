import { useEffect, useRef, useState } from 'react';
import { useLiveMessages } from './LiveMessages';

const MIN_PING_INTERVAL_MS = 1_200;
const TYPING_IDLE_MS = 2_500;
const PEER_EXPIRY_MS = 4_500;

export function useChatTyping(conversationId: string, visible: boolean) {
  const { socket } = useLiveMessages();
  const session = useRef<{ activity: () => void; stop: () => void } | null>(null);
  const [typing, setTyping] = useState<{ conversationId: string; userIds: string[] }>();

  useEffect(() => {
    setTyping(undefined);
    if (!socket || !conversationId || !visible) return;

    let lastPing: number | undefined;
    let sentTyping = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const peerTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const relay = (isTyping: boolean) => {
      if (socket.connected) socket.emit('conversation:typing', { conversationId, isTyping });
    };
    const stop = () => {
      clearTimeout(idleTimer);
      if (sentTyping) relay(false);
      sentTyping = false;
    };
    const activity = () => {
      if (!socket.connected) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stop, TYPING_IDLE_MS);
      const now = Date.now();
      if (lastPing === undefined || now - lastPing >= MIN_PING_INTERVAL_MS) {
        lastPing = now;
        sentTyping = true;
        relay(true);
      }
    };
    const updatePeers = () => setTyping({ conversationId, userIds: [...peerTimers.keys()] });
    const clearPeer = (userId: string) => {
      const timer = peerTimers.get(userId);
      if (timer === undefined) return;
      clearTimeout(timer);
      peerTimers.delete(userId);
      updatePeers();
    };
    const clearPeers = () => {
      peerTimers.forEach((timer) => clearTimeout(timer));
      peerTimers.clear();
    };
    const onPeerTyping = (event?: { conversationId?: unknown; userId?: unknown; isTyping?: unknown }) => {
      if (event?.conversationId !== conversationId || typeof event.userId !== 'string' || typeof event.isTyping !== 'boolean') return;
      const { userId } = event;
      if (!event.isTyping) {
        clearPeer(userId);
        return;
      }
      const timer = peerTimers.get(userId);
      clearTimeout(timer);
      peerTimers.set(userId, setTimeout(() => clearPeer(userId), PEER_EXPIRY_MS));
      if (timer === undefined) updatePeers();
    };
    const onMessage = (event?: { conversationId?: unknown; senderId?: unknown }) => {
      if (event?.conversationId === conversationId && typeof event.senderId === 'string') clearPeer(event.senderId);
    };
    const onDisconnect = () => {
      stop();
      lastPing = undefined;
      clearPeers();
      setTyping(undefined);
    };

    session.current = { activity, stop };
    socket.on('conversation:typing', onPeerTyping);
    socket.on('message:received', onMessage);
    socket.on('group-message:received', onMessage);
    socket.on('disconnect', onDisconnect);
    return () => {
      session.current = null;
      stop();
      clearPeers();
      socket.off('conversation:typing', onPeerTyping);
      socket.off('message:received', onMessage);
      socket.off('group-message:received', onMessage);
      socket.off('disconnect', onDisconnect);
    };
  }, [conversationId, socket, visible]);

  return {
    typingUserIds: visible && socket && typing?.conversationId === conversationId ? typing.userIds : [],
    updateTyping: (hasText: boolean) => {
      if (hasText) session.current?.activity();
      else session.current?.stop();
    },
    stopTyping: () => session.current?.stop(),
  };
}
