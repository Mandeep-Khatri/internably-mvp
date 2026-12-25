import React, { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { AccessibilityInfo, Alert, Animated, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { api } from '@/api/client';

const REACTIONS = {
  LOVE: { emoji: '❤️', label: 'Love' },
  LIKE: { emoji: '👍', label: 'Like' },
  FIRE: { emoji: '🔥', label: 'Fire' },
  LAUGH: { emoji: '😂', label: 'Laugh' },
} as const;

export type ReactionKind = keyof typeof REACTIONS;
export type ReactionSummary = { myReaction: ReactionKind | null; reactionCounts: Partial<Record<ReactionKind, number>> };
const kinds = Object.keys(REACTIONS) as ReactionKind[];
const choiceSize = 44;
const popupPadding = 3;
const popupHeight = choiceSize + popupPadding * 2;
export type ReactionPickerAnchor = { left: number; top: number; bottom: number; right?: number };
type ReactionPickerProps = {
  selected?: ReactionKind | null;
  disabled?: boolean;
  onSelect: (kind: ReactionKind | null) => void;
};

export async function setReaction(endpoint: string, kind: ReactionKind | null) {
  return (await api.put<ReactionSummary>(endpoint, { kind })).data;
}

export function useSetReaction(endpoint: string, onSuccess: (summary: ReactionSummary) => void) {
  return useMutation({
    mutationFn: (kind: ReactionKind | null) => setReaction(endpoint, kind),
    onSuccess,
    onError: () => Alert.alert('Couldn’t update reaction', 'Please try again.'),
  });
}

export function previewReaction(summary: ReactionSummary, kind: ReactionKind | null): ReactionSummary {
  const reactionCounts = { ...summary.reactionCounts };
  if (summary.myReaction) reactionCounts[summary.myReaction] = Math.max(0, (reactionCounts[summary.myReaction] ?? 0) - 1);
  if (kind) reactionCounts[kind] = (reactionCounts[kind] ?? 0) + 1;
  return { myReaction: kind, reactionCounts };
}

function ReactionPicker({
  selected, disabled, onSelect, singleRow = false,
}: ReactionPickerProps & { singleRow?: boolean }) {
  return (
    <View style={[styles.picker, singleRow && styles.pickerRow]} accessibilityLabel="Choose a reaction">
      {kinds.map((kind) => (
        <Pressable
          key={kind}
          accessibilityRole="button"
          accessibilityLabel={kind === selected ? `Remove ${REACTIONS[kind].label} reaction` : REACTIONS[kind].label}
          accessibilityState={{ selected: kind === selected, disabled }}
          disabled={disabled}
          onPress={() => onSelect(kind === selected ? null : kind)}
          style={[styles.choice, singleRow && styles.popupChoice, kind === selected && styles.selected]}
        >
          <Text style={styles.emoji}>{REACTIONS[kind].emoji}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ReactionPopup({
  anchor, onClose, ...pickerProps
}: ReactionPickerProps & { anchor: ReactionPickerAnchor; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const leftEdge = insets.left + spacing.sm;
  const rightEdge = width - insets.right - spacing.sm;
  const topEdge = insets.top + spacing.sm;
  const bottomEdge = height - insets.bottom - spacing.sm;
  const popupWidth = Math.min(kinds.length * choiceSize + popupPadding * 2, rightEdge - leftEdge);
  const above = anchor.top - popupHeight - spacing.xs;
  const top = above >= topEdge
    ? above
    : Math.max(topEdge, Math.min(anchor.bottom + spacing.xs, bottomEdge - popupHeight));
  const alignedLeft = anchor.right === undefined ? anchor.left : anchor.right - popupWidth;
  const left = Math.max(leftEdge, Math.min(alignedLeft, rightEdge - popupWidth));

  return (
    <Modal transparent onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close reaction picker"
          onPress={onClose}
        />
        <View style={[styles.popup, { left, top, width: popupWidth }]}>
          <ReactionPicker {...pickerProps} singleRow />
        </View>
      </View>
    </Modal>
  );
}

export function ReactionCounts({ summary, inBubble = false }: { summary: Partial<ReactionSummary>; inBubble?: boolean }) {
  const { myReaction } = summary;
  const previousReaction = useRef(myReaction);
  const [scale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const changed = previousReaction.current !== myReaction;
    previousReaction.current = myReaction;
    if (!changed || !myReaction) return;

    let active = true;
    const animation = Animated.sequence([
      Animated.timing(scale, { toValue: 1.2, duration: 120, delay: inBubble ? 160 : 0, useNativeDriver: true }),
      Animated.timing(scale, { toValue: 1, duration: 140, useNativeDriver: true }),
    ]);
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (active && !reduced) animation.start();
    }).catch(() => {});

    return () => {
      active = false;
      animation.stop();
      scale.setValue(1);
    };
  }, [inBubble, myReaction, scale]);

  const activeKinds = kinds.filter((kind) => (summary.reactionCounts?.[kind] ?? 0) > 0);
  if (activeKinds.length === 0) return null;
  if (myReaction && activeKinds.includes(myReaction)) {
    activeKinds.splice(activeKinds.indexOf(myReaction), 1);
    activeKinds.unshift(myReaction);
  }
  return (
    <View style={[styles.counts, inBubble && styles.bubbleCounts]}>
      {activeKinds.map((kind) => {
        const selected = kind === myReaction;
        const count = summary.reactionCounts?.[kind] ?? 0;
        return (
          <Animated.View key={kind} style={[styles.badge, selected && styles.activeBadge, selected && { transform: [{ scale }] }]}>
            <Text accessible accessibilityLabel={`${REACTIONS[kind].label}, ${count}`} style={styles.count}>
              <Text style={styles.reactionEmoji}>{REACTIONS[kind].emoji}</Text>
              {(!inBubble || count > 1) && ` ${count}`}
            </Text>
          </Animated.View>
        );
      })}
    </View>
  );
}

export function ReactionButton({
  summary, busy, onSelect,
}: {
  summary: ReactionSummary;
  busy: boolean;
  onSelect: (kind: ReactionKind | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const quickReactionLabel = summary.myReaction
    ? `Remove ${REACTIONS[summary.myReaction].label} reaction`
    : 'React with Like';

  function togglePicker() {
    setExpanded((open) => !open);
  }

  function selectReaction(kind: ReactionKind | null) {
    setExpanded(false);
    onSelect(kind);
  }

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={quickReactionLabel}
        accessibilityHint="Press and hold to choose an emoji"
        accessibilityState={{ selected: !!summary.myReaction, disabled: busy, expanded }}
        accessibilityActions={[{ name: 'longpress', label: 'Choose reaction' }]}
        onAccessibilityAction={togglePicker}
        disabled={busy}
        onLongPress={togglePicker}
        onPress={() => selectReaction(summary.myReaction ? null : 'LIKE')}
        style={styles.button}
      >
        {!summary.reactionCounts.LIKE && !summary.myReaction && <Feather name="thumbs-up" size={19} color={colors.muted} />}
        <ReactionCounts summary={summary} />
      </Pressable>
      {expanded && (
        <ReactionPicker selected={summary.myReaction} disabled={busy} onSelect={selectReaction} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface },
  choice: { width: choiceSize, minHeight: choiceSize, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  popup: { position: 'absolute' },
  pickerRow: {
    alignSelf: 'stretch',
    flexWrap: 'nowrap',
    borderWidth: 0,
    borderRadius: radius.pill,
    padding: popupPadding,
    elevation: 4,
    boxShadow: '0 2px 10px rgba(0, 0, 0, 0.18)',
  },
  popupChoice: { flex: 1, width: undefined, borderRadius: radius.pill },
  selected: { backgroundColor: '#DDF0DF' },
  emoji: { fontSize: 19 },
  button: { minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  counts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  bubbleCounts: { alignSelf: 'flex-end', marginTop: spacing.xs },
  badge: { backgroundColor: colors.surface, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: 6, paddingVertical: 2 },
  activeBadge: { backgroundColor: '#F1FAEF', borderColor: colors.primary },
  count: { ...typography.caption, color: colors.text },
  reactionEmoji: { fontSize: 15 },
});
