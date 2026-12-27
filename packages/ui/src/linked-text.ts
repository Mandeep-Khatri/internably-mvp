import { find } from 'linkifyjs';

export type LinkedTextPart = {
  text: string;
  start: number;
  url?: string;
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
