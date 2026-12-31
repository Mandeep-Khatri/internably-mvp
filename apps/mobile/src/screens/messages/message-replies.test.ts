import { describe, expect, it } from '@jest/globals';
import { completesReplySwipe, isReplySwipe, replyPreview } from './message-replies';

describe('message replies', () => {
  it('starts reply swipes toward the center and leaves short or vertical drags alone', () => {
    expect(isReplySwipe(12, 2, 8, 'right')).toBe(true);
    expect(isReplySwipe(-12, 2, 8, 'left')).toBe(true);
    expect(isReplySwipe(-12, 2, 8, 'right')).toBe(false);
    expect(isReplySwipe(12, 2, 8, 'left')).toBe(false);
    expect(isReplySwipe(12, 12, 8, 'right')).toBe(false);
    expect(isReplySwipe(-7, 3, 8, 'left')).toBe(false);
  });

  it('counts the movement before the responder grant for quick swipes in either direction', () => {
    expect(completesReplySwipe({ dx: 12, dy: 2 }, { dx: 22, dy: 4 }, 'right')).toBe(true);
    expect(completesReplySwipe({ dx: -36, dy: 3 }, { dx: 0, dy: 0 }, 'left')).toBe(true);
    expect(completesReplySwipe({ dx: 12, dy: 2 }, { dx: 20, dy: 3 }, 'right')).toBe(false);
    expect(completesReplySwipe({ dx: 12, dy: 2 }, { dx: 25, dy: 33 }, 'right')).toBe(false);
    expect(completesReplySwipe({ dx: 12, dy: 2 }, { dx: -53, dy: 4 }, 'right')).toBe(false);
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
