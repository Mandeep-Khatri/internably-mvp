import { Platform } from 'react-native';

export const gifApiKey = Platform.select({
  ios: process.env.EXPO_PUBLIC_GIPHY_IOS_KEY,
  android: process.env.EXPO_PUBLIC_GIPHY_ANDROID_KEY,
});

const gifIdPattern = /^[A-Za-z0-9]{1,64}$/;

export type ChatGif = {
  id: string;
  title: string;
  credit: string;
  previewUrl: string;
  mediaUrl: string;
};

type GiphyGif = {
  id?: string;
  rating?: string;
  title?: string;
  username?: string;
  source_tld?: string;
  user?: { display_name?: string };
  images?: { fixed_width_small?: { url?: string }; fixed_width?: { url?: string }; downsized?: { url?: string } };
};

function giphyMediaUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'giphy.com' || url.hostname.endsWith('.giphy.com'))
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

function toChatGif(item: GiphyGif | undefined): ChatGif | undefined {
  if (!item?.id || !gifIdPattern.test(item.id)) return undefined;
  const previewUrl = giphyMediaUrl(item.images?.fixed_width_small?.url) ?? giphyMediaUrl(item.images?.fixed_width?.url);
  const mediaUrl = giphyMediaUrl(item.images?.downsized?.url) ?? previewUrl;
  if (!mediaUrl) return undefined;

  return {
    id: item.id,
    title: item.title?.trim() || 'Animated GIF',
    credit: item.user?.display_name?.trim() || item.username?.trim() || item.source_tld?.trim() || '',
    mediaUrl,
    previewUrl: previewUrl ?? mediaUrl,
  };
}

async function requestGiphy<T>(path: string, params: Record<string, string>, signal: AbortSignal) {
  if (!gifApiKey) throw new Error('GIFs aren’t available on this build.');
  const query = new URLSearchParams({ ...params, api_key: gifApiKey, rating: 'g' });
  const response = await fetch(`https://api.giphy.com/v1/gifs/${path}?${query}`, {
    signal,
    headers: { 'Cache-Control': 'no-cache, no-store' },
  });
  if (response.status === 404) return undefined;
  if (response.status === 429) throw new Error('Too many GIF requests. Try again in a little while.');
  if (!response.ok) throw new Error('Couldn’t load GIFs. Please try again.');
  const body = (await response.json()) as { data?: T };
  return body.data;
}

export async function browseChatGifs(query: string, signal: AbortSignal) {
  const gifs = await requestGiphy<GiphyGif[]>(query ? 'search' : 'trending', query ? { limit: '24', q: query } : { limit: '24' }, signal);
  return (gifs ?? []).flatMap((item) => {
    const gif = toChatGif(item);
    return gif ? [gif] : [];
  });
}

export async function getChatGif(id: string, signal: AbortSignal) {
  if (!gifApiKey || !gifIdPattern.test(id)) return undefined;
  const item = await requestGiphy<GiphyGif | []>(id, {}, signal);
  if (!item || Array.isArray(item) || item.id !== id || item.rating !== 'g') return undefined;
  return toChatGif(item);
}
