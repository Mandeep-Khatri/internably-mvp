import { afterEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('react-native', () => ({ Platform: { select: () => 'test-client-key' } }));
jest.mock('expo/virtual/env', () => ({ env: { EXPO_PUBLIC_GIPHY_IOS_KEY: 'test-client-key' } }));

import { browseChatGifs, getChatGif } from './chat-gifs';

const gif = {
  id: 'gif123',
  rating: 'g',
  title: 'Hello',
  username: 'creator',
  images: { fixed_width_small: { url: 'https://media.giphy.com/media/gif123/preview.gif?token=123' } },
};

describe('Chat GIFs', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('requests rated search results and preserves the original media URL and creator', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [gif] })));
    const signal = new AbortController().signal;

    await expect(browseChatGifs('hello & welcome', signal)).resolves.toEqual([{
      id: 'gif123', title: 'Hello', credit: 'creator',
      previewUrl: gif.images.fixed_width_small.url, mediaUrl: gif.images.fixed_width_small.url,
    }]);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/v1/gifs/search');
    expect(url.searchParams.get('q')).toBe('hello & welcome');
    expect(url.searchParams.get('rating')).toBe('g');
  });

  it('does not display a GIF with a higher rating or an unexpected media host', async () => {
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { ...gif, rating: 'pg' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: { ...gif, images: { fixed_width_small: { url: 'https://giphy.com.example/foreign.gif' } } },
      })));
    const signal = new AbortController().signal;

    await expect(getChatGif('gif123', signal)).resolves.toBeUndefined();
    await expect(getChatGif('gif123', signal)).resolves.toBeUndefined();
  });
});
