import { describe, expect, it } from '@jest/globals';
import { splitLinkedText } from '../src/linked-text';

describe('post links', () => {
  it('opens the exact App Store URL without including trailing punctuation', () => {
    const url = 'https://apps.apple.com/us/app/internably/id6843574581';
    const content = `Download it (${url}).`;
    const parts = splitLinkedText(content);

    expect(parts.map(({ text }) => text).join('')).toBe(content);
    expect(parts.filter((part) => part.url)).toEqual([{ start: 13, text: url, url }]);
  });

  it('supports multiple web links, bare domains, and query strings', () => {
    const parts = splitLinkedText('internably.com\nhttps://example.com/?a=1&b=2');
    expect(parts.map(({ url }) => url).filter(Boolean)).toEqual([
      'https://internably.com',
      'https://example.com/?a=1&b=2',
    ]);
  });

  it('leaves plain text, email addresses, and non-web URLs as text', () => {
    const content = 'Email hello@example.com or use ftp://example.com';
    expect(splitLinkedText(content)).toEqual([{ start: 0, text: content }]);
  });
});
