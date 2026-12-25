import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { getChatGif, gifApiKey, type ChatGif } from '@/api/chat-gifs';

export function GifAttribution() {
  return (
    <Image
      source={require('../../../assets/powered-by-giphy.png')}
      style={styles.attribution}
      contentFit="contain"
      accessible
      accessibilityLabel="Powered by GIPHY"
    />
  );
}

export function GifPreview({ gif, thumbnail = false }: { gif: ChatGif; thumbnail?: boolean }) {
  return (
    <>
      <Image
        source={{ uri: thumbnail ? gif.previewUrl : gif.mediaUrl }}
        accessibilityLabel={gif.title}
        accessible
        cachePolicy="none"
        autoplay={!thumbnail}
        contentFit={thumbnail ? 'cover' : 'contain'}
        style={[styles.preview, thumbnail && styles.thumbnail]}
      />
      {!!gif.credit && <Text numberOfLines={1} style={styles.credit}>{gif.credit}</Text>}
    </>
  );
}

export function ChatGifBubble({ gifId, visible, onLongPress }: {
  gifId?: string | null; visible: boolean; onLongPress: () => void;
}) {
  const [gif, setGif] = useState<ChatGif>();
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setGif(undefined);
    setState('loading');
    if (!visible || !gifId || !gifApiKey) return;
    const controller = new AbortController();
    void getChatGif(gifId, controller.signal).then((loaded) => {
      if (controller.signal.aborted) return;
      setGif(loaded);
      setState(loaded ? 'ready' : 'unavailable');
    }).catch(() => {
      if (!controller.signal.aborted) setState('error');
    });
    return () => controller.abort();
  }, [attempt, gifId, visible]);

  return (
    <View style={styles.bubble}>
      {visible && gif && state === 'ready' ? (
        <>
          <GifPreview gif={gif} />
          <GifAttribution />
        </>
      ) : (
        <View style={styles.placeholder}>
          {visible && gifId && gifApiKey && state === 'loading' ? (
            <ActivityIndicator accessibilityLabel="Loading GIF" color={colors.primary} />
          ) : state === 'error' && visible ? (
            <Pressable
              accessibilityRole="button"
              accessibilityActions={[{ name: 'longpress', label: 'Choose a reaction' }]}
              onAccessibilityAction={onLongPress}
              onPress={() => setAttempt((current) => current + 1)}
              onLongPress={onLongPress}
            >
              <Text style={styles.credit}>Couldn’t load GIF. Retry</Text>
            </Pressable>
          ) : (
            <Text style={styles.credit}>{state === 'unavailable' ? 'GIF unavailable' : 'Sent a GIF'}</Text>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { width: 210, maxWidth: '100%', gap: spacing.xs },
  preview: { width: '100%', aspectRatio: 1, borderRadius: radius.sm, backgroundColor: colors.background },
  thumbnail: { aspectRatio: 1.2 },
  credit: { ...typography.caption, color: colors.muted },
  attribution: { width: 110, maxWidth: '100%', height: 24 },
  placeholder: { width: '100%', aspectRatio: 1, backgroundColor: colors.background, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
});
