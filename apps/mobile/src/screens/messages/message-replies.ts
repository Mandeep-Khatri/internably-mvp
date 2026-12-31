import { splitMentionText, type MentionTag } from '@internably/ui/src/linked-text';

export type ReplySource = { type?: 'TEXT' | 'PHOTO' | 'GIF' | 'POST_SHARE'; content: string; mentions?: MentionTag[] };

export function replyPreview(message: ReplySource) {
  switch (message.type) {
    case 'PHOTO': return 'Photo';
    case 'GIF': return 'GIF';
    case 'POST_SHARE': return 'Shared post';
    default: return message.mentions?.length
      ? splitMentionText(message.content, message.mentions).map(({ text }) => text).join('').trim()
      : message.content.trim();
  }
}

export type ReplySwipeDirection = 'left' | 'right';

export function isReplySwipe(dx: number, dy: number, distance: number, direction: ReplySwipeDirection) {
  const horizontal = direction === 'right' ? dx : -dx;
  return horizontal >= distance && horizontal > Math.abs(dy) * 1.4;
}

export const REPLY_SWIPE_DISTANCE = 34;

export function completesReplySwipe(
  initial: { dx: number; dy: number },
  rest: { dx: number; dy: number },
  direction: ReplySwipeDirection,
) {
  return isReplySwipe(initial.dx + rest.dx, initial.dy + rest.dy, REPLY_SWIPE_DISTANCE, direction);
}
