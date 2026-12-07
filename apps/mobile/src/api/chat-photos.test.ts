import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as ImagePicker from 'expo-image-picker';
import { chooseChatPhoto, getChatPhoto, sendChatPhoto } from './chat-photos';
import { api } from './client';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
jest.mock('./client', () => ({ api: { get: jest.fn(), post: jest.fn() } }));

describe('Chat photo attachments', () => {
  const photo = { uri: 'file:///photo.jpg', width: 2, height: 1, base64: '/9j/4A==' };
  const picker = jest.mocked(ImagePicker.launchImageLibraryAsync);

  beforeEach(() => { jest.resetAllMocks(); });

  it('leaves the picker result as a draft without sending it', async () => {
    picker.mockResolvedValueOnce({ canceled: false, assets: [photo] });
    await expect(chooseChatPhoto()).resolves.toEqual({ uri: photo.uri, base64: photo.base64 });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('keeps cancellation and oversized files out of the upload flow', async () => {
    picker.mockResolvedValueOnce({ canceled: true, assets: null })
      .mockResolvedValueOnce({ canceled: false, assets: [{ ...photo, base64: 'A'.repeat(3_000_000) }] });
    await expect(chooseChatPhoto()).resolves.toBeUndefined();
    await expect(chooseChatPhoto()).rejects.toThrow('too large');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('uses the authenticated conversation endpoints rather than a public image URL', async () => {
    jest.mocked(api.post).mockResolvedValueOnce({ data: { id: 'message-1' } });
    await sendChatPhoto('thread-1', 'Caption', photo);
    expect(api.post).toHaveBeenCalledWith('/conversations/thread-1/photo-messages', {
      content: 'Caption', imageBase64: photo.base64,
    }, expect.objectContaining({ timeout: 30_000 }));

    const { signal } = new AbortController();
    jest.mocked(api.get).mockResolvedValueOnce({ data: { mimeType: 'image/jpeg', ...photo } });
    await expect(getChatPhoto('thread-1', 'message-1', signal)).resolves.toEqual({
      uri: 'data:image/jpeg;base64,' + photo.base64, width: 2, height: 1,
    });
    expect(api.get).toHaveBeenCalledWith('/conversations/thread-1/messages/message-1/photo', { signal });
  });
});
