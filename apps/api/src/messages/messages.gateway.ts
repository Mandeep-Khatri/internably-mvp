import { HttpException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { JwtStrategy } from '../auth/jwt.strategy';
import { MessageAccessService } from './message-access.service';

type MessageNotice = {
  conversationId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  type: 'TEXT' | 'POST_SHARE' | 'PHOTO' | 'GIF';
};

type AccessClaims = Parameters<JwtStrategy['validate']>[0] & { exp: number };
type TypingUpdate = { conversationId: string; isTyping: boolean };

function isTypingUpdate(value: unknown): value is TypingUpdate {
  if (!value || typeof value !== 'object') return false;
  const { conversationId, isTyping } = value as Partial<TypingUpdate>;
  return typeof conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(conversationId)
    && typeof isTyping === 'boolean';
}

@WebSocketGateway({ namespace: '/messages-live', transports: ['websocket'] })
export class MessagesGateway implements OnGatewayInit<Namespace>, OnGatewayConnection<Socket> {
  private readonly logger = new Logger(MessagesGateway.name);
  private readonly typing = new WeakMap<Socket, { conversationId?: string; lastStart: number }>();
  private namespace?: Namespace;

  constructor(
    private readonly jwtService: JwtService,
    private readonly strategy: JwtStrategy,
    private readonly access: MessageAccessService,
  ) {}

  afterInit(namespace: Namespace) {
    this.namespace = namespace;
    namespace.use((socket, next) => {
      void this.authenticate(socket).then(() => next(), () => next(new Error('Unauthorized')));
    });
  }

  async handleConnection(socket: Socket) {
    const { userId, expiresAt } = socket.data;
    const remaining = expiresAt - Date.now();
    if (typeof userId !== 'string' || !Number.isFinite(remaining) || remaining <= 0) {
      socket.disconnect();
      return;
    }
    // Do not keep delivering notices to sockets after their access token expires.
    const expiry = setTimeout(() => socket.disconnect(), Math.min(remaining, 2_147_483_647));
    socket.once('disconnect', () => clearTimeout(expiry));
    await socket.join(this.userRoom(userId));
  }

  emitMessage(recipientIds: string[], notice: MessageNotice) {
    if (!recipientIds.length) return;
    // Recipient IDs always come from the persisted conversation, never from the socket.
    this.namespace?.to(recipientIds.map((id) => this.userRoom(id))).emit('message:received', notice);
  }

  emitGroupMessage(recipientIds: string[], notice: MessageNotice) {
    if (!recipientIds.length) return;
    this.namespace?.to(recipientIds.map((id) => this.userRoom(id))).emit('group-message:received', notice);
  }

  emitRead(recipientIds: string[], conversationId: string) {
    if (!recipientIds.length) return;
    this.namespace?.to(recipientIds.map((id) => this.userRoom(id))).emit('conversation:read', { conversationId });
  }

  emitMessageChanged(recipientIds: string[], conversationId: string) {
    if (!recipientIds.length) return;
    this.namespace?.to(recipientIds.map((id) => this.userRoom(id))).emit('message:changed', { conversationId });
  }

  emitMessagingRequests(userIds: string[]) {
    if (!userIds.length) return;
    this.namespace?.to(userIds.map((id) => this.userRoom(id))).emit('messaging:requests-changed');
  }

  emitGroupDeparture(userId: string, conversationId: string) {
    this.namespace?.to(this.userRoom(userId)).emit('group-membership:ended', { conversationId });
  }

  emitHistoryCleared(userId: string, conversationId: string, clearedAt: string) {
    this.namespace?.to(this.userRoom(userId)).emit('conversation:cleared', { conversationId, clearedAt });
  }

  @SubscribeMessage('conversation:typing')
  async relayTyping(@ConnectedSocket() socket: Socket, @MessageBody() update: unknown) {
    const { userId, expiresAt } = socket.data;
    const now = Date.now();
    if (!socket.connected || typeof userId !== 'string' || !(now < expiresAt) || !isTypingUpdate(update)) return;

    const { conversationId, isTyping } = update;
    const previous = this.typing.get(socket);
    if (isTyping && previous && now - previous.lastStart < 900) return;
    if (!isTyping && previous?.conversationId !== conversationId) return;
    const state = { conversationId: isTyping ? conversationId : undefined, lastStart: isTyping ? now : previous?.lastStart ?? now };
    this.typing.set(socket, state);

    try {
      const peers = await this.access.messagingPeers(userId, conversationId);
      // A newer start or stop may have arrived while the database query was running.
      if (!socket.connected || Date.now() >= expiresAt || this.typing.get(socket) !== state) return;
      this.namespace?.to(peers.map((id) => this.userRoom(id))).volatile.emit('conversation:typing', {
        conversationId, userId, isTyping,
      });
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        this.logger.warn('Could not relay a typing update');
      }
    }
  }

  private async authenticate(socket: Socket) {
    const token = socket.handshake.auth.token;
    if (typeof token !== 'string' || !token || token.length > 4096) throw new Error('Invalid token');
    const claims = await this.jwtService.verifyAsync<AccessClaims>(token, {
      secret: process.env.JWT_ACCESS_SECRET || 'change_me_access',
    });
    if (typeof claims.sub !== 'string' || !claims.sub || !Number.isFinite(claims.exp)) throw new Error('Invalid session');
    const user = await this.strategy.validate(claims);
    socket.data.userId = user.sub;
    socket.data.expiresAt = claims.exp * 1000;
  }

  private userRoom(userId: string) {
    return 'user:' + userId;
  }
}
