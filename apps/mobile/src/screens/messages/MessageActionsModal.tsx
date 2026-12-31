import React, { useState } from 'react';
import { Feather } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing } from '@internably/ui/src';
import { useMentionInput } from '../shared/useMentionInput';
import GroupMentionSuggestions from './GroupMentionSuggestions';
import type { GroupMentionMember } from './group-mention-members';

type Props = {
  initialContent: string;
  mentionMembers?: GroupMentionMember[];
  canEdit: boolean;
  canDelete: boolean;
  busy: boolean;
  failed: boolean;
  onReply?: () => void;
  onSave: (content: string) => void;
  onDelete: () => void;
  onClose: () => void;
};

const DESTRUCTIVE = '#B42318';

export default function MessageActionsModal({ initialContent, mentionMembers, canEdit, canDelete, busy, failed, onReply, onSave, onDelete, onClose }: Props) {
  const [stage, setStage] = useState<'actions' | 'edit' | 'delete'>('actions');
  const [draft, setDraft] = useState(initialContent);
  const mention = useMentionInput(draft, setDraft, Boolean(mentionMembers && stage === 'edit' && !busy), 4000);
  const content = draft.trim();
  const canSave = Boolean(content && content !== initialContent && !busy);

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.card} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.title}>
            {stage === 'edit' ? 'Edit message' : stage === 'delete' ? 'Delete this message?' : 'Message options'}
          </Text>
          {stage === 'actions' && (
            <View>
              {!!onReply && (
                <Pressable accessibilityRole="button" disabled={busy} style={styles.option} onPress={onReply}>
                  <Feather name="corner-up-left" size={18} color={colors.text} />
                  <Text style={styles.optionLabel}>Reply</Text>
                </Pressable>
              )}
              {!!initialContent && (
                <Pressable accessibilityRole="button" disabled={busy} style={styles.option} onPress={async () => {
                  await Clipboard.setStringAsync(initialContent);
                  onClose();
                }}>
                  <Feather name="copy" size={18} color={colors.text} />
                  <Text style={styles.optionLabel}>Copy text</Text>
                </Pressable>
              )}
              {canEdit && (
                <Pressable accessibilityRole="button" disabled={busy} style={styles.option} onPress={() => setStage('edit')}>
                  <Feather name="edit-2" size={18} color={colors.text} />
                  <Text style={styles.optionLabel}>Edit</Text>
                </Pressable>
              )}
              {canDelete && (
                <Pressable accessibilityRole="button" disabled={busy} style={styles.option} onPress={() => setStage('delete')}>
                  <Feather name="trash-2" size={18} color={DESTRUCTIVE} />
                  <Text style={[styles.optionLabel, styles.destructiveText]}>Delete</Text>
                </Pressable>
              )}
            </View>
          )}
          {stage === 'edit' && (
            <>
              <TextInput
                accessibilityLabel="Message text"
                autoFocus
                multiline
                editable={!busy}
                maxLength={4000}
                value={draft}
                {...mention.inputProps}
                style={styles.input}
              />
              {mention.active && mentionMembers && (
                <GroupMentionSuggestions members={mentionMembers} query={mention.active.query} onSelect={mention.choose} />
              )}
            </>
          )}
          {stage === 'delete' && <Text style={styles.description}>This removes the message from the chat for both people.</Text>}
          {failed && (
            <Text accessibilityRole="alert" style={styles.error}>
              {stage === 'edit' ? 'Couldn’t save your edit. Try again.' : 'Couldn’t delete the message. Try again.'}
            </Text>
          )}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={busy} style={styles.button} onPress={onClose}>
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
            {stage === 'edit' && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSave, busy }}
                disabled={!canSave}
                style={[styles.button, styles.save, !canSave && styles.disabled]}
                onPress={() => onSave(content)}
              >
                <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</Text>
              </Pressable>
            )}
            {stage === 'delete' && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy, busy }}
                disabled={busy}
                style={[styles.button, styles.delete, busy && styles.disabled]}
                onPress={onDelete}
              >
                <Text style={styles.saveText}>{busy ? 'Deleting…' : 'Delete'}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#00000055', padding: spacing.xl },
  card: { width: '100%', maxWidth: 420, backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  option: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  optionLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
  destructiveText: { color: DESTRUCTIVE },
  description: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  input: { minHeight: 84, maxHeight: 180, backgroundColor: colors.background, color: colors.text, borderRadius: radius.sm, padding: spacing.sm, fontSize: 15, textAlignVertical: 'top' },
  error: { color: DESTRUCTIVE, fontSize: 13 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.xs },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.sm },
  cancel: { color: colors.text, fontWeight: '600' },
  save: { backgroundColor: colors.primary },
  delete: { backgroundColor: DESTRUCTIVE },
  saveText: { color: colors.surface, fontWeight: '600' },
  disabled: { opacity: 0.5 },
});
