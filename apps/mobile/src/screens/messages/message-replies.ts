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

const REPLY_SWIPE_SLOP = 3;
const HORIZONTAL_RATIO = 1.25;
export const REPLY_SWIPE_DISTANCE = 18;

export function replySwipeIntent(dx: number, dy: number, direction: ReplySwipeDirection) {
  'worklet';
  const inward = direction === 'right' ? dx : -dx;
  const vertical = Math.abs(dy);
  if (inward >= REPLY_SWIPE_SLOP && inward > vertical * HORIZONTAL_RATIO) return 'reply';
  if (vertical >= REPLY_SWIPE_SLOP || inward <= -REPLY_SWIPE_SLOP) return 'fail';
  return 'pending';
}

export function completesReplySwipe(dx: number, dy: number, direction: ReplySwipeDirection) {
  'worklet';
  const inward = direction === 'right' ? dx : -dx;
  return inward >= REPLY_SWIPE_DISTANCE && inward > Math.abs(dy) * HORIZONTAL_RATIO;
}
