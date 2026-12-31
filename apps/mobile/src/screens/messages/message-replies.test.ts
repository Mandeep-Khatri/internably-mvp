import { describe, expect, it } from '@jest/globals';
import { completesReplySwipe, replyPreview, replySwipeIntent } from './message-replies';

describe('message replies', () => {
  it('starts tracking the first inward movement and leaves taps and scrolling alone', () => {
    expect(replySwipeIntent(3, 1, 'right')).toBe('reply');
    expect(replySwipeIntent(-3, -1, 'left')).toBe('reply');
    expect(replySwipeIntent(1, 1, 'right')).toBe('pending');
    expect(replySwipeIntent(-3, 0, 'right')).toBe('fail');
    expect(replySwipeIntent(3, 0, 'left')).toBe('fail');
    expect(replySwipeIntent(3, 3, 'right')).toBe('fail');
    expect(replySwipeIntent(-2, -8, 'left')).toBe('fail');
  });

  it('accepts a short inward swipe on release and cancels on reversal or vertical movement', () => {
    expect(completesReplySwipe(18, 4, 'right')).toBe(true);
    expect(completesReplySwipe(-18, -4, 'left')).toBe(true);
    expect(completesReplySwipe(17, 0, 'right')).toBe(false);
    expect(completesReplySwipe(23, 20, 'right')).toBe(false);
    expect(completesReplySwipe(-23, 0, 'right')).toBe(false);
  });

  it('uses text or a compact media label for the quote', () => {
    expect(replyPreview({ content: ' See you later ' })).toBe('See you later');
    expect(replyPreview({ type: 'PHOTO', content: '' })).toBe('Photo');
    expect(replyPreview({ type: 'GIF', content: 'Sent a GIF' })).toBe('GIF');
    expect(replyPreview({ type: 'POST_SHARE', content: '' })).toBe('Shared post');
  });

  it('shows a mentioned member’s name in the reply preview', () => {
    expect(replyPreview({
      content: 'Hi @bh!',
      mentions: [{ offsets: [3], user: { id: 'peer', username: 'bh', profile: { firstName: 'Bryson', lastName: 'Hannah' } } }],
    })).toBe('Hi Bryson Hannah!');
  });
});
