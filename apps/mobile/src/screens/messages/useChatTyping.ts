import { useEffect, useRef, useState } from 'react';
import { useLiveMessages } from './LiveMessages';

const MIN_PING_INTERVAL_MS = 1_200;
const TYPING_IDLE_MS = 2_500;
const PEER_EXPIRY_MS = 4_500;

export function useChatTyping(conversationId: string, visible: boolean) {
  const { socket } = useLiveMessages();
  const session = useRef<{ activity: () => void; stop: () => void } | null>(null);
  const [typingConversation, setTypingConversation] = useState<string | null>(null);

  useEffect(() => {
    setTypingConversation(null);
    if (!socket || !conversationId || !visible) return;

    let lastPing: number | undefined;
    let sentTyping = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let peerTimer: ReturnType<typeof setTimeout> | undefined;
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
    const clearPeer = () => {
      clearTimeout(peerTimer);
      setTypingConversation(null);
    };
    const onPeerTyping = (event?: { conversationId?: unknown; isTyping?: unknown }) => {
      if (event?.conversationId !== conversationId || typeof event.isTyping !== 'boolean') return;
      clearTimeout(peerTimer);
      setTypingConversation(event.isTyping ? conversationId : null);
      if (event.isTyping) peerTimer = setTimeout(clearPeer, PEER_EXPIRY_MS);
    };
    const onMessage = (event?: { conversationId?: unknown }) => {
      if (event?.conversationId === conversationId) clearPeer();
    };
    const onDisconnect = () => {
      stop();
      lastPing = undefined;
      clearPeer();
    };

    session.current = { activity, stop };
    socket.on('conversation:typing', onPeerTyping);
    socket.on('message:received', onMessage);
    socket.on('disconnect', onDisconnect);
    return () => {
      session.current = null;
      stop();
      clearTimeout(peerTimer);
      socket.off('conversation:typing', onPeerTyping);
      socket.off('message:received', onMessage);
      socket.off('disconnect', onDisconnect);
    };
  }, [conversationId, socket, visible]);

  return {
    isPeerTyping: Boolean(visible && socket && conversationId && typingConversation === conversationId),
    updateTyping: (hasText: boolean) => {
      if (hasText) session.current?.activity();
      else session.current?.stop();
    },
    stopTyping: () => session.current?.stop(),
  };
}
