import * as Clipboard from 'expo-clipboard';
import React from 'react';
import { Alert, Linking, StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import type { LinkedTextPart } from './linked-text';

type Props = {
  parts: LinkedTextPart[];
  style?: StyleProp<TextStyle>;
  linkStyle?: StyleProp<TextStyle>;
  onPressText?: () => void;
  onPressMention?: (userId: string) => void;
  onLongPress?: () => void;
};

async function openLink(url: string, canCopyLink: boolean) {
  try {
    await Linking.openURL(url);
  } catch {
    if (canCopyLink) Alert.alert('Couldn’t open link', 'Touch and hold the link to copy it.');
    else Alert.alert('Couldn’t open link');
  }
}

async function copyLink(url: string) {
  try {
    if (await Clipboard.setStringAsync(url)) {
      Alert.alert('Link copied');
      return;
    }
  } catch {
    // The clipboard can be unavailable on some devices or browsers.
  }
  Alert.alert('Couldn’t copy link');
}

export function LinkedText({ parts, style, linkStyle, onPressText, onPressMention, onLongPress }: Props) {
  return (
    <Text style={style}>
      {parts.map(({ start, text, url, userId }) => url ? (
        <Text
          key={start}
          accessibilityRole="link"
          accessibilityHint={onLongPress ? 'Touch and hold to choose a reaction' : 'Touch and hold to copy the link'}
          onPress={(event) => {
            event.stopPropagation();
            void openLink(url, !onLongPress);
          }}
          onLongPress={(event) => {
            event.stopPropagation();
            if (onLongPress) onLongPress();
            else void copyLink(url);
          }}
          style={[styles.link, linkStyle]}
        >
          {text}
        </Text>
      ) : userId && onPressMention ? (
        <Text
          key={start}
          accessibilityRole="link"
          accessibilityHint="Opens the mentioned profile"
          onPress={(event) => {
            event.stopPropagation();
            onPressMention(userId);
          }}
          onLongPress={onLongPress && ((event) => {
            event.stopPropagation();
            onLongPress();
          })}
          style={styles.mention}
        >
          {text}
        </Text>
      ) : (
        <Text key={start} onPress={onPressText} onLongPress={onLongPress}>{text}</Text>
      ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  link: { color: '#1E6BD6', textDecorationLine: 'underline' },
  mention: { color: '#12672B', fontWeight: '600' },
});
