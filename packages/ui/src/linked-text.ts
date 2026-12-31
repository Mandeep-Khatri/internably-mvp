import { find } from 'linkifyjs';

export type LinkedTextPart = {
  text: string;
  start: number;
  url?: string;
  userId?: string;
};

export type MentionTag = {
  offsets: number[];
  user: {
    id: string;
    username: string;
    profile?: { firstName?: string | null; lastName?: string | null } | null;
  };
};

export function splitLinkedText(content: string): LinkedTextPart[] {
  const parts: LinkedTextPart[] = [];
  let start = 0;

  for (const link of find(content, 'url', { defaultProtocol: 'https' })) {
    if (!/^https?:\/\//i.test(link.href)) continue;
    if (link.start > start) parts.push({ start, text: content.slice(start, link.start) });
    parts.push({ start: link.start, text: link.value, url: link.href });
    start = link.end;
  }

  if (start < content.length) parts.push({ start, text: content.slice(start) });
  return parts;
}

export function splitMentionText(content: string, mentions: MentionTag[] = []): LinkedTextPart[] {
  const tags = mentions.flatMap(({ user, offsets }) => {
    const handle = `@${user.username}`;
    const name = [user.profile?.firstName?.trim(), user.profile?.lastName?.trim()].filter(Boolean).join(' ');
    return offsets.map((start) => ({ start, handle, label: name || user.username, userId: user.id }));
  }).sort((left, right) => left.start - right.start);
  const parts: LinkedTextPart[] = [];
  let cursor = 0;

  function addPlainOrLinkedText(end: number) {
    for (const part of splitLinkedText(content.slice(cursor, end))) {
      parts.push({ ...part, start: part.start + cursor });
    }
  }

  for (const { start, handle, label, userId } of tags) {
    if (!Number.isInteger(start) || start < cursor) continue;
    const end = start + handle.length;
    const text = content.slice(start, end);
    if (text.toLowerCase() !== handle.toLowerCase()) continue;
    addPlainOrLinkedText(start);
    parts.push({ start, text: label, userId });
    cursor = end;
  }
  addPlainOrLinkedText(content.length);
  return parts;
}
