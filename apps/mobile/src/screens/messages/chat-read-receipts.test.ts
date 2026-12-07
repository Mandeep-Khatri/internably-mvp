import { describe, expect, it } from '@jest/globals';
import { newestVisibleIncoming, outgoingReceipt, readNoticeThread } from './chat-read-receipts';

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
});
