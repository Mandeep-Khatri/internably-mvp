import { ForbiddenException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { Namespace, Socket } from 'socket.io';
import type { JwtStrategy } from '../auth/jwt.strategy';
import { MessagesGateway } from './messages.gateway';
import type { MessageAccessService } from './message-access.service';

describe('MessagesGateway', () => {
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit, volatile: { emit } }));
  const use = jest.fn();
  const jwt = { verifyAsync: jest.fn() };
  const strategy = { validate: jest.fn() };
  const access = { messagingPeers: jest.fn() };
  const gateway = new MessagesGateway(
    jwt as unknown as JwtService, strategy as unknown as JwtStrategy, access as unknown as MessageAccessService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    gateway.afterInit({ use, to } as unknown as Namespace);
  });

  afterEach(() => jest.useRealTimers());

  function connect(auth: object) {
    const middle = use.mock.calls[0][0];
    const socket = {
      handshake: { auth }, data: {}, join: jest.fn(), disconnect: jest.fn(), once: jest.fn(),
    };
    return {
      socket,
      authenticated: new Promise<Error | undefined>((resolve) => middle(socket, resolve)),
    };
  }

  it('rejects missing or invalid credentials and joins no rooms', async () => {
    jwt.verifyAsync.mockRejectedValueOnce(new Error('bad token'));
    const missing = connect({});
    const invalid = connect({ token: 'bad' });
    await expect(missing.authenticated).resolves.toEqual(new Error('Unauthorized'));
    await expect(invalid.authenticated).resolves.toEqual(new Error('Unauthorized'));
    expect(missing.socket.join).not.toHaveBeenCalled();
    expect(invalid.socket.join).not.toHaveBeenCalled();
    expect(strategy.validate).not.toHaveBeenCalled();
  });

  it('joins the room derived from a validated account and disconnects at token expiry', async () => {
    jest.useFakeTimers();
    const exp = Math.floor(Date.now() / 1000) + 5;
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'alice', exp });
    strategy.validate.mockResolvedValueOnce({ sub: 'alice' });
    const { socket, authenticated } = connect({ token: 'valid', userId: 'someone-else' });
    await expect(authenticated).resolves.toBeUndefined();
    await gateway.handleConnection(socket as unknown as Socket);
    expect(socket.join).toHaveBeenCalledWith('user:alice');
    jest.advanceTimersByTime(5000);
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });

  it('emits only to the private recipient rooms', () => {
    const notice = { conversationId: 'thread-1', messageId: 'message-1', senderId: 'alice', senderName: 'A student', type: 'TEXT' as const };
    gateway.emitMessage(['bob'], notice);
    expect(to).toHaveBeenCalledWith(['user:bob']);
    expect(emit).toHaveBeenCalledWith('message:received', notice);
  });

  it('notifies only the two private participants of an updated read cursor', () => {
    gateway.emitRead(['alice', 'bob'], 'thread-1');
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(['user:alice', 'user:bob']);
    expect(emit).toHaveBeenCalledWith('conversation:read', { conversationId: 'thread-1' });
  });

  it('refreshes a changed message only for participants and sends no message content', () => {
    gateway.emitMessageChanged([], 'thread-1');
    gateway.emitMessageChanged(['alice', 'bob'], 'thread-1');
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(['user:alice', 'user:bob']);
    expect(emit).toHaveBeenCalledWith('message:changed', { conversationId: 'thread-1' });
  });

  function signedInSocket() {
    return { connected: true, data: { userId: 'alice', expiresAt: Date.now() + 10_000 } } as Socket;
  }

  it('relays typing to authorized peer rooms without draft contents and throttles repeated updates', async () => {
    const socket = signedInSocket();
    const event = { conversationId: 'thread-1', isTyping: true, content: 'draft', userId: 'spoofed' };
    access.messagingPeers.mockResolvedValue(['bob']);
    await gateway.relayTyping(socket, event);
    await gateway.relayTyping(socket, event);

    expect(access.messagingPeers).toHaveBeenCalledTimes(1);
    expect(access.messagingPeers).toHaveBeenCalledWith('alice', 'thread-1');
    expect(to).toHaveBeenCalledWith(['user:bob']);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('conversation:typing', { conversationId: 'thread-1', userId: 'alice', isTyping: true });

    await gateway.relayTyping(socket, { ...event, isTyping: false });
    expect(emit).toHaveBeenLastCalledWith('conversation:typing', { conversationId: 'thread-1', userId: 'alice', isTyping: false });
  });

  it('never relays typing for a forbidden thread or an expired socket', async () => {
    const expired = signedInSocket();
    expired.data.expiresAt = 0;
    const event = { conversationId: 'thread-1', isTyping: true };
    access.messagingPeers.mockRejectedValueOnce(new ForbiddenException());
    await gateway.relayTyping(expired, event);
    await gateway.relayTyping(signedInSocket(), event);
    expect(access.messagingPeers).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });

  it('suppresses a start that completes after the composer has already stopped', async () => {
    const socket = signedInSocket();
    let resolveStart!: (peers: string[]) => void;
    access.messagingPeers
      .mockReturnValueOnce(new Promise<string[]>((resolve) => { resolveStart = resolve; }))
      .mockResolvedValueOnce(['bob']);
    const start = gateway.relayTyping(socket, { conversationId: 'thread-1', isTyping: true });
    await gateway.relayTyping(socket, { conversationId: 'thread-1', isTyping: false });
    resolveStart(['bob']);
    await start;
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('conversation:typing', { conversationId: 'thread-1', userId: 'alice', isTyping: false });
  });
});
