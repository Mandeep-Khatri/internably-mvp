import { describe, expect, it } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { clearChatCaches, isChatClearNotice } from './chat-history';

const notice = { conversationId: 'thread', clearedAt: '2026-12-07T12:00:00Z' };
const old = { id: 'old', createdAt: notice.clearedAt };
const newer = { id: 'new', createdAt: '2026-12-07T12:01:00Z' };

describe('clearChatCaches', () => {
  it('removes the chat, old thread messages, their photos, and related notifications only', async () => {
    const client = new QueryClient();
    const otherThread = { id: 'other', messages: [old] };
    const otherNotification = { type: 'MESSAGE', entityId: 'other' };
    const otherNotificationType = { type: 'LIKE', entityId: 'thread' };
    const oldPhoto = ['chat-photo', 'me', 'thread', 'old'];
    const otherPhoto = ['chat-photo', 'me', 'other', 'old'];
    client.setQueryData(['conversations'], [{ id: 'thread', messages: [old] }, otherThread]);
    client.setQueryData(['messages', 'thread'], [old]);
    client.setQueryData(['messages', 'other'], [old]);
    client.setQueryData(['notifications'], [{ ...old, type: 'MESSAGE', entityId: 'thread' }, otherNotification, otherNotificationType]);
    client.setQueryData(oldPhoto, 'deleted photo');
    client.setQueryData(otherPhoto, 'other photo');

    await clearChatCaches(client, notice);

    expect(client.getQueryData(['conversations'])).toEqual([otherThread]);
    expect(client.getQueryData(['messages', 'thread'])).toEqual([]);
    expect(client.getQueryData(['messages', 'other'])).toEqual([old]);
    expect(client.getQueryData(['notifications'])).toEqual([otherNotification, otherNotificationType]);
    expect(client.getQueryData(oldPhoto)).toBeUndefined();
    expect(client.getQueryData(otherPhoto)).toBe('other photo');
    client.clear();
  });

  it('keeps messages and notifications newer than the cutoff even if a clear event is delivered twice', async () => {
    const client = new QueryClient();
    const thread = { id: 'thread', messages: [newer] };
    const notification = { ...newer, type: 'MESSAGE', entityId: 'thread' };
    client.setQueryData(['conversations'], [thread]);
    client.setQueryData(['messages', 'thread'], [old, newer]);
    client.setQueryData(['notifications'], [notification]);
    await clearChatCaches(client, notice);
    await clearChatCaches(client, notice);
    expect(client.getQueryData(['conversations'])).toEqual([thread]);
    expect(client.getQueryData(['messages', 'thread'])).toEqual([newer]);
    expect(client.getQueryData(['notifications'])).toEqual([notification]);
    client.clear();
  });

  it('rejects invalid realtime clear events', () => {
    expect(isChatClearNotice(notice)).toBe(true);
    expect(isChatClearNotice({ ...notice, clearedAt: 'not a date' })).toBe(false);
    expect(isChatClearNotice({ ...notice, conversationId: '../thread' })).toBe(false);
  });
});
