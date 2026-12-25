import { StyleSheet, Text } from 'react-native';
import { colors, radius } from '@internably/ui/src';

export default function MessageReadStatus({ status }: { status: 'Read' | 'Unread' }) {
  return <Text style={[styles.label, status === 'Unread' && styles.unread]}>{status}</Text>;
}

const styles = StyleSheet.create({
  label: {
    alignSelf: 'flex-start',
    backgroundColor: '#EBE8DF',
    color: colors.text,
    borderRadius: radius.pill,
    overflow: 'hidden',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  unread: { backgroundColor: '#DDF0DF', color: '#116526', fontWeight: '700' },
});
