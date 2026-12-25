import { Feather } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { browseChatGifs, type ChatGif } from '@/api/chat-gifs';
import { GifAttribution, GifPreview } from './ChatGifMedia';

type Props = {
  sending: boolean;
  sendFailed: boolean;
  onSend: (id: string) => void;
  onClose: () => void;
};

export default function ChatGifPicker({ sending, sendFailed, onSend, onClose }: Props) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState({ text: '' });
  const [gifs, setGifs] = useState<ChatGif[]>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<ChatGif>();

  useEffect(() => {
    const controller = new AbortController();
    setGifs(undefined);
    setError('');
    void browseChatGifs(query.text, controller.signal).then((results) => {
      if (!controller.signal.aborted) setGifs(results);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Couldn’t load GIFs.');
    });
    return () => controller.abort();
  }, [query]);

  return (
    <Modal animationType="slide" onRequestClose={() => { if (!sending) onClose(); }}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{selected ? 'Preview GIF' : 'GIFs'}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close GIF picker" disabled={sending} onPress={onClose} style={styles.iconButton}>
              <Feather name="x" size={22} color={colors.text} />
            </Pressable>
          </View>
          {selected ? (
            <View style={styles.preview}>
              <GifPreview gif={selected} />
              {!!sendFailed && <Text accessibilityRole="alert" style={styles.error}>Couldn’t send GIF. Try again.</Text>}
              <View style={styles.buttons}>
                <Pressable accessibilityRole="button" disabled={sending} style={styles.cancel} onPress={() => setSelected(undefined)}>
                  <Text style={styles.cancelText}>Back</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={sending} style={styles.send} onPress={() => onSend(selected.id)}>
                  <Text style={styles.sendText}>{sending ? 'Sending…' : 'Send GIF'}</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              <View style={styles.search}>
                <TextInput
                  accessibilityLabel="Search GIFs"
                  placeholder="Search GIFs"
                  placeholderTextColor={colors.muted}
                  value={draft}
                  onChangeText={setDraft}
                  onSubmitEditing={() => setQuery({ text: draft.trim() })}
                  returnKeyType="search"
                  maxLength={50}
                  style={styles.input}
                />
                <Pressable accessibilityRole="button" accessibilityLabel="Search GIFs" onPress={() => setQuery({ text: draft.trim() })} style={styles.iconButton}>
                  <Feather name="search" size={20} color={colors.primary} />
                </Pressable>
              </View>
              <Text style={styles.section}>{query.text ? 'Search results' : 'Trending'}</Text>
              {error ? (
                <View style={styles.empty}>
                  <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
                  <Pressable accessibilityRole="button" onPress={() => setQuery({ text: query.text })} style={styles.cancel}>
                    <Text style={styles.cancelText}>Retry</Text>
                  </Pressable>
                </View>
              ) : gifs ? (
                <FlatList
                  data={gifs}
                  keyExtractor={(gif) => gif.id}
                  numColumns={2}
                  columnWrapperStyle={styles.columns}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item }) => (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Preview ${item.title}${item.credit ? ` by ${item.credit}` : ''}`} onPress={() => setSelected(item)} style={styles.cell}>
                      <GifPreview gif={item} thumbnail />
                    </Pressable>
                  )}
                  ListEmptyComponent={<Text style={styles.empty}>No GIFs found.</Text>}
                />
              ) : <ActivityIndicator accessibilityLabel="Loading GIFs" style={styles.empty} color={colors.primary} />}
            </>
          )}
          <View style={styles.footer}><GifAttribution /></View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingHorizontal: spacing.md, backgroundColor: colors.background, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.sectionHeader, color: colors.text },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface },
  input: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: spacing.md, color: colors.text, ...typography.body },
  section: { ...typography.secondary, fontWeight: '700', color: colors.text },
  columns: { gap: spacing.sm },
  cell: { width: '48%', marginBottom: spacing.sm },
  empty: { flex: 1, marginTop: spacing.lg, textAlign: 'center', alignItems: 'center' },
  footer: { alignItems: 'center', marginTop: 'auto', paddingVertical: spacing.sm },
  preview: { width: '100%', maxWidth: 380, alignSelf: 'center', gap: spacing.sm },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  cancel: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center' },
  cancelText: { ...typography.button, color: colors.text },
  send: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.primary, justifyContent: 'center' },
  sendText: { ...typography.button, color: colors.surface },
  error: { ...typography.secondary, color: '#B42318' },
});
