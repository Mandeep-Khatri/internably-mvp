import { useEffect, useState } from 'react';
import type { TextInputProps } from 'react-native';
import { activeMentionAtSelection, insertMentionIntoDraft, type DraftSelection } from './mention-draft';

export function useMentionInput(draft: string, onChange: (text: string) => void, enabled: boolean, maxLength?: number) {
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState<DraftSelection>({ start: 0, end: 0 });
  const [forcedSelection, setForcedSelection] = useState<DraftSelection>();
  const [insertedCaret, setInsertedCaret] = useState<number>();
  const active = enabled && focused && !forcedSelection && insertedCaret !== selection.start
    ? activeMentionAtSelection(draft, selection) : null;

  useEffect(() => {
    if (!forcedSelection) return;
    // Native inputs can apply a programmatic selection without emitting a selection event.
    const frame = requestAnimationFrame(() => setForcedSelection(undefined));
    return () => cancelAnimationFrame(frame);
  }, [forcedSelection]);

  function choose(username: string) {
    if (!active) return;
    const next = insertMentionIntoDraft(draft, active, username);
    if (maxLength !== undefined && next.draft.length > maxLength) return;
    onChange(next.draft);
    setSelection(next.selection);
    setForcedSelection(next.selection);
    setInsertedCaret(next.selection.start);
  }

  const inputProps = {
    onFocus: () => setFocused(true),
    onBlur: () => { setFocused(false); setForcedSelection(undefined); },
    selection: forcedSelection,
    onSelectionChange: ({ nativeEvent: { selection: next } }) => {
      if (forcedSelection) {
        if (forcedSelection.start !== next.start || forcedSelection.end !== next.end) return;
        setForcedSelection(undefined);
      }
      setSelection(next);
      if (next.start !== insertedCaret || next.start !== next.end) setInsertedCaret(undefined);
    },
    onChangeText: (text) => {
      onChange(text);
      setForcedSelection(undefined);
      setInsertedCaret(undefined);
    },
  } satisfies Pick<TextInputProps, 'onFocus' | 'onBlur' | 'selection' | 'onSelectionChange' | 'onChangeText'>;

  return { active, inputProps, choose };
}
