import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { chooseChatPhoto, getChatPhoto, sendChatPhoto, takeChatPhoto } from './chat-photos';
import { api } from './client';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('./client', () => ({ api: { get: jest.fn(), post: jest.fn() } }));

describe('Chat photo attachments', () => {
  const photo = { uri: 'file:///photo.jpg', width: 2, height: 1, base64: '/9j/4A==' };
  const picker = jest.mocked(ImagePicker.launchImageLibraryAsync);
  const camera = jest.mocked(ImagePicker.launchCameraAsync);
  const permission = jest.mocked(ImagePicker.requestCameraPermissionsAsync);
  const manipulate = jest.mocked(ImageManipulator.manipulate);
  const allowed = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as Awaited<ReturnType<typeof permission>>;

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

  it('requests camera access and prepares a resized JPEG draft without uploading it', async () => {
    const saveAsync = jest.fn<() => Promise<typeof photo>>().mockResolvedValue(photo);
    const image = { saveAsync, release: jest.fn() };
    const context = { resize: jest.fn(), renderAsync: jest.fn(async () => image), release: jest.fn() };
    manipulate.mockReturnValueOnce(context as unknown as ReturnType<typeof ImageManipulator.manipulate>);
    permission.mockResolvedValueOnce(allowed);
    camera.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///capture.jpg', width: 3024, height: 4032 }] });

    await expect(takeChatPhoto()).resolves.toEqual({ uri: photo.uri, base64: photo.base64 });
    expect(permission).toHaveBeenCalledTimes(1);
    expect(camera).toHaveBeenCalledWith({ mediaTypes: ['images'], quality: 1 });
    expect(manipulate).toHaveBeenCalledWith('file:///capture.jpg');
    expect(context.resize).toHaveBeenCalledWith({ height: 1600 });
    expect(saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.75, base64: true });
    expect(image.release).toHaveBeenCalledTimes(1);
    expect(context.release).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('keeps the library available when camera access is denied', async () => {
    permission.mockResolvedValueOnce({ ...allowed, status: 'denied' as typeof allowed.status, granted: false, canAskAgain: false });
    picker.mockResolvedValueOnce({ canceled: false, assets: [photo] });
    await expect(takeChatPhoto()).rejects.toThrow('device settings');
    await expect(chooseChatPhoto()).resolves.toEqual({ uri: photo.uri, base64: photo.base64 });
    expect(camera).not.toHaveBeenCalled();
  });

  it('leaves the draft alone when the camera is canceled', async () => {
    permission.mockResolvedValueOnce(allowed);
    camera.mockResolvedValueOnce({ canceled: true, assets: null });
    await expect(takeChatPhoto()).resolves.toBeUndefined();
    expect(manipulate).not.toHaveBeenCalled();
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
