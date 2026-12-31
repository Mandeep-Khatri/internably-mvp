import { describe, expect, it } from '@jest/globals';
import { groupReadersByMessage, newestVisibleIncoming, outgoingReceipt, readNoticeThread } from './chat-read-receipts';
import { groupTypingLabel } from './messaging-display';

describe('chat read receipts', () => {
  const sent = '2026-12-07T12:00:00.000Z';

  it('stays unread until the peer’s read cursor reaches the message', () => {
    expect(outgoingReceipt(sent, null)).toBe('Unread');
    expect(outgoingReceipt(sent, '2026-12-07T11:59:59.999Z')).toBe('Unread');
    expect(outgoingReceipt(sent, sent)).toBe('Read');
    expect(outgoingReceipt(sent, '2026-12-07T12:00:00.001Z')).toBe('Read');
  });

  it('shows no receipt if the API doesn’t supply a peer cursor or a timestamp is invalid', () => {
    expect(outgoingReceipt(sent)).toBeUndefined();
    expect(outgoingReceipt(sent, 'invalid')).toBeUndefined();
    expect(outgoingReceipt(undefined, sent)).toBeUndefined();
  });

  it('acknowledges only the newest incoming bubble that is in view, not an outgoing or offscreen bubble', () => {
    const messages = [
      { id: 'offscreen', senderId: 'peer' },
      { id: 'mine', senderId: 'viewer' },
      { id: 'seen', sender: { id: 'peer' } },
      { id: 'older', senderId: 'peer' },
    ];
    expect(newestVisibleIncoming(messages, 'viewer', new Set(['mine', 'older', 'seen']))?.id).toBe('seen');
    expect(newestVisibleIncoming(messages, 'viewer', new Set(['mine']))).toBeUndefined();
    expect(newestVisibleIncoming(messages, undefined, new Set(['seen']))).toBeUndefined();
  });

  it('accepts only a valid conversation ID for realtime updates', () => {
    expect(readNoticeThread({ conversationId: 'thread_1' })).toBe('thread_1');
    expect(readNoticeThread({ conversationId: '../thread' })).toBeUndefined();
    expect(readNoticeThread(null)).toBeUndefined();
  });

  it('places each group member on the newest incoming message their cursor reaches', () => {
    const older = '2026-12-07T11:58:00Z';
    const recent = '2026-12-07T11:59:00Z';
    const joinedAt = '2026-12-07T11:00:00Z';
    const first = { user: { id: 'first' }, joinedAt, lastReadAt: recent };
    const second = { user: { id: 'second' }, joinedAt, lastReadAt: recent };
    const viewer = { user: { id: 'viewer' }, joinedAt, lastReadAt: sent };
    const justJoined = { user: { id: 'new' }, joinedAt: sent, lastReadAt: sent };
    const unread = { user: { id: 'unread' }, joinedAt, lastReadAt: null };
    const messages = [
      { id: 'latest', senderId: 'viewer', createdAt: sent },
      { id: 'recent', senderId: 'first', createdAt: recent },
      { id: 'older', senderId: 'viewer', createdAt: older },
    ];
    expect(groupReadersByMessage(messages, [first, second, viewer, justJoined, unread], 'viewer')).toEqual(
      new Map([['older', [first]], ['recent', [second]]]),
    );
    expect(groupReadersByMessage(messages, [{ ...first, lastReadAt: sent }], 'viewer')).toEqual(
      new Map([['latest', [{ ...first, lastReadAt: sent }]]]),
    );
  });

  it('names all active group typists with the correct verb', () => {
    expect(groupTypingLabel([])).toBeUndefined();
    expect(groupTypingLabel(['Bryson'])).toBe('Bryson is typing…');
    expect(groupTypingLabel(['Bryson', 'Mandeep'])).toBe('Bryson and Mandeep are typing…');
  });
});
