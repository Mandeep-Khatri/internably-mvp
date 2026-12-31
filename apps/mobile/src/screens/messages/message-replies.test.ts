import { describe, expect, it } from '@jest/globals';
import { isReplySwipe, replyPreview } from './message-replies';

describe('message replies', () => {
  it('accepts a reply swipe to either side and rejects vertical scrolls and short drags', () => {
    expect(isReplySwipe(58, 6, 54)).toBe(true);
    expect(isReplySwipe(-58, -6, 54)).toBe(true);
    expect(isReplySwipe(58, 54, 54)).toBe(false);
    expect(isReplySwipe(-7, 3, 54)).toBe(false);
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
