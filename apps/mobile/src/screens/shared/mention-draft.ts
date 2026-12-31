export type DraftSelection = { start: number; end: number };

export function activeMentionAtSelection(draft: string, selection: DraftSelection) {
  if (selection.start !== selection.end || selection.start > draft.length) return null;
  const caret = selection.start;
  const token = draft.slice(0, caret).match(/(^|[\s([{“‘"'])@([\p{L}\p{N}_.]{0,64})$/u);
  if (!token) return null;
  const suffix = draft.slice(caret).match(/^[\p{L}\p{N}_.]*/u)?.[0].replace(/\.+$/, '') ?? '';
  return { start: caret - token[2].length - 1, end: caret + suffix.length, query: token[2] };
}

export function insertMentionIntoDraft(
  draft: string,
  mention: NonNullable<ReturnType<typeof activeMentionAtSelection>>,
  username: string,
) {
  const before = draft.slice(0, mention.start);
  const after = draft.slice(mention.end);
  const handle = `@${username}`;
  const separator = !after || !/^[\s.,!?;:)\]}]/.test(after) ? ' ' : '';
  const caret = before.length + handle.length + separator.length;
  return { draft: before + handle + separator + after, selection: { start: caret, end: caret } };
}
