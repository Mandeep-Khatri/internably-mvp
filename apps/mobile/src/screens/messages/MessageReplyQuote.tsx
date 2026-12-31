import { colors, radius, spacing } from '@internably/ui/src';
import { StyleSheet, Text, View } from 'react-native';
import { replyPreview, type ReplySource } from './message-replies';

export default function MessageReplyQuote({ name, message }: { name?: string; message?: ReplySource }) {
  return (
    <View style={styles.quote}>
      {!!name && <Text style={styles.author} numberOfLines={1}>{name}</Text>}
      <Text style={styles.preview} numberOfLines={1}>{message ? replyPreview(message) : 'Original message unavailable'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  quote: { borderStartColor: colors.primary, borderStartWidth: 2, borderRadius: radius.sm, backgroundColor: '#00000008', paddingHorizontal: spacing.sm, paddingVertical: 4 },
  author: { color: colors.primary, fontWeight: '700', fontSize: 12 },
  preview: { color: colors.muted, fontSize: 13 },
});
