import { describe, expect, it } from '@jest/globals';
import { splitMentionText } from '../../../../../packages/ui/src/linked-text';
import { activeMentionAtSelection, insertMentionIntoDraft } from './mention-draft';

describe('Mentions', () => {
  it('suggests a student at the caret, replaces a partial handle, and preserves text and punctuation', () => {
    const draft = '🎉 Congrats @brice! Great news.';
    const caret = draft.indexOf('@brice') + 3;
    const token = activeMentionAtSelection(draft, { start: caret, end: caret });
    expect(token?.query).toBe('br');
    const inserted = insertMentionIntoDraft(draft, token!, 'bryson.h');
    expect(inserted.draft).toBe('🎉 Congrats @bryson.h! Great news.');
    expect(inserted.selection.start).toBe(inserted.draft.indexOf('!'));
  });

  it('only suggests at the current mention token', () => {
    for (const draft of ['Email me@exam', 'https://example.com/@exam', '@completed ', 'Nothing here']) {
      expect(activeMentionAtSelection(draft, { start: draft.length, end: draft.length })).toBeNull();
    }
    expect(activeMentionAtSelection('Hey @', { start: 5, end: 5 })?.query).toBe('');
  });

  it('renders full names for repeated mentions while preserving punctuation and web links', () => {
    const content = '🎉 @Bryson. See https://example.com and @bryson!';
    const offsets = [content.indexOf('@Bryson'), content.indexOf('@bryson')];
    const user = { id: 'peer', username: 'bryson', profile: { firstName: ' Bryson ', lastName: 'Hannah' } };
    const parts = splitMentionText(content, [{ offsets, user }]);
    expect(parts.map((part) => part.text).join('')).toBe('🎉 Bryson Hannah. See https://example.com and Bryson Hannah!');
    expect(parts.filter((part) => part.userId)).toEqual([
      { start: offsets[0], text: 'Bryson Hannah', userId: 'peer' },
      { start: offsets[1], text: 'Bryson Hannah', userId: 'peer' },
    ]);
    expect(parts.filter((part) => part.url).map((part) => part.url)).toEqual(['https://example.com']);
  });

  it('uses the username without an @ when the tagged profile has no name', () => {
    const user = { id: 'peer', username: 'bryson', profile: { firstName: ' ', lastName: null } };
    const parts = splitMentionText('Thanks @bryson!', [{ offsets: [7], user }]);
    expect(parts).toContainEqual({ start: 7, text: 'bryson', userId: 'peer' });
  });
});
