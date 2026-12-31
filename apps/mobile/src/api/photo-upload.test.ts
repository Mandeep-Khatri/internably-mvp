import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { File } from 'expo-file-system';
import { uploadPhoto } from './photo-upload';
import { ResourcesApi } from './resources';

jest.mock('expo-file-system', () => ({ File: jest.fn(), UploadType: { MULTIPART: 'multipart' } }));
jest.mock('./resources', () => ({ ResourcesApi: { mediaUploadUrl: jest.fn(), mediaConfirm: jest.fn() } }));

describe('photo uploads', () => {
  const photo = { uri: 'file:///picture.heic', width: 256, height: 256, mimeType: 'image/heic' };
  const upload = jest.fn<() => Promise<{ status: number; body: string }>>();
  const provision = jest.mocked(ResourcesApi.mediaUploadUrl);
  const confirm = jest.mocked(ResourcesApi.mediaConfirm);

  beforeEach(() => {
    jest.resetAllMocks();
    const mockFile = File as unknown as jest.Mock<() => { exists: boolean; name: string; upload: typeof upload }>;
    mockFile.mockReturnValue({ exists: true, name: 'picture.heic', upload });
    provision.mockResolvedValue({
      provider: 'cloudinary', method: 'POST', uploadUrl: 'https://api.cloudinary.com/v1_1/example/auto/upload',
      fields: { upload_preset: 'fixture' },
    });
    confirm.mockResolvedValue(undefined);
    upload.mockResolvedValue({
      status: 200,
      body: JSON.stringify({ secure_url: 'https://res.cloudinary.com/example/image/upload/picture.heic', resource_type: 'image' }),
    });
  });

  it.each(['avatar', 'post'] as const)('confirms a device-compatible URL as kind %s', async (kind) => {
    const url = 'https://res.cloudinary.com/example/image/upload/picture.jpg';
    await expect(uploadPhoto(photo, kind)).resolves.toBe(url);
    expect(provision).toHaveBeenCalledWith({ fileName: 'picture.heic', mimeType: 'image/heic', kind });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith({ url, mimeType: 'image/jpeg', kind });
  });

  it('reports a failed profile photo upload without confirming an asset', async () => {
    upload.mockResolvedValueOnce({ status: 400, body: '{}' });
    await expect(uploadPhoto(photo, 'avatar')).rejects.toThrow('finish setup without it');
    expect(confirm).not.toHaveBeenCalled();
  });
});
