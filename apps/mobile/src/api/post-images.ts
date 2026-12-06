import { File } from 'expo-file-system';
import type { ImagePickerAsset } from 'expo-image-picker';
import { fetch } from 'expo/fetch';
import { ResourcesApi } from './resources';

const imageMimeTypes: Partial<Record<string, string>> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
};

export async function uploadPostImage(photo: ImagePickerAsset) {
  const file = new File(photo.uri);
  const fileName = file.name || photo.fileName || 'post-photo.jpg';
  const mimeType = photo.mimeType || imageMimeTypes[fileName.split('.').pop()?.toLowerCase() ?? ''] || 'image/jpeg';
  if (!mimeType.startsWith('image/')) throw new Error('Choose an image from your photo library.');

  const kind = 'post';
  const upload = await ResourcesApi.mediaUploadUrl({ fileName, mimeType, kind });
  if (upload.provider !== 'cloudinary' || upload.method !== 'POST') {
    throw new Error('Photo uploads are unavailable right now. Try again or post without a photo.');
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(upload.fields ?? {})) form.append(key, String(value));
  form.append('file', file);
  const response = await fetch(upload.uploadUrl, { method: 'POST', body: form });
  if (!response.ok) throw new Error('Couldn’t upload your photo. Try again.');
  const image = await response.json() as { secure_url?: string; resource_type?: string };
  if (!image.secure_url || image.resource_type !== 'image') {
    throw new Error('The uploaded photo couldn’t be read. Try a different image.');
  }

  const delivery = /^(https:\/\/[^/?#\s]+\/[^?#\s]+)([?#].*)?$/.exec(image.secure_url);
  if (!delivery) throw new Error('The photo upload didn’t return a secure image link.');
  const [, imagePath, suffix = ''] = delivery;
  // Deliver formats like HEIC as JPEG so the same post can render on iPhone and Android.
  const displayFormat = /\.(jpe?g|png|webp|gif)$/i.exec(imagePath)?.[1].toLowerCase();
  const url = displayFormat ? image.secure_url : imagePath.replace(/\.[^./]+$/, '') + '.jpg' + suffix;
  await ResourcesApi.mediaConfirm({ url, mimeType: (displayFormat && imageMimeTypes[displayFormat]) || 'image/jpeg', kind });
  return url;
}
