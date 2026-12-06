import { isAxiosError } from 'axios';
import { File, UploadType } from 'expo-file-system';
import type { ImagePickerAsset } from 'expo-image-picker';
import { ResourcesApi } from './resources';

const imageMimeTypes: Partial<Record<string, string>> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
};

export class PostPhotoError extends Error {}

function apiError(status: number | undefined, action: string) {
  return new PostPhotoError(status === 401
    ? 'Your session expired. Sign back in to upload a photo.'
    : `Couldn’t ${action}${status ? ` (HTTP ${status})` : ''}. Try again.`);
}

type UploadResponse = { secure_url?: string; resource_type?: string; error?: { message?: string } };

function parseUpload(body: string): UploadResponse | undefined {
  try { return JSON.parse(body) as UploadResponse; } catch { return undefined; }
}

export async function uploadPostImage(photo: ImagePickerAsset) {
  const file = new File(photo.uri);
  if (!file.exists) throw new PostPhotoError('The selected photo is no longer available. Choose it again.');
  const fileName = file.name || photo.fileName || 'post-photo.jpg';
  const mimeType = photo.mimeType || imageMimeTypes[fileName.split('.').pop()?.toLowerCase() ?? ''] || 'image/jpeg';
  if (!mimeType.startsWith('image/')) throw new PostPhotoError('Choose an image from your photo library.');

  const kind = 'post';
  const upload = await ResourcesApi.mediaUploadUrl({ fileName, mimeType, kind }).catch((error: unknown) => {
    throw apiError(isAxiosError(error) ? error.response?.status : undefined, 'start the photo upload');
  });
  if (upload.provider !== 'cloudinary' || upload.method !== 'POST') {
    throw new PostPhotoError('Photo uploads aren’t enabled on the server. You can still post without a photo.');
  }

  const { public_id, ...parameters } = Object.fromEntries(
    Object.entries(upload.fields ?? {}).map(([key, value]) => [key, String(value)]),
  );
  const sendFile = (fields: Record<string, string>) => file.upload(upload.uploadUrl, {
    httpMethod: 'POST', uploadType: UploadType.MULTIPART, fieldName: 'file', mimeType,
    parameters: fields, sessionType: 'foreground',
  }).catch(() => { throw new PostPhotoError('Couldn’t reach photo storage. Check your connection and try again.'); });

  let response = await sendFile(public_id ? { ...parameters, public_id } : parameters);
  let image = parseUpload(response.body);
  // Some unsigned presets require Cloudinary to assign the asset ID.
  if (response.status === 400 && public_id && /public\s*[_ ]id/i.test(image?.error?.message ?? '')
    && /not allowed|disallow|cannot|can't/i.test(image?.error?.message ?? '')) {
    response = await sendFile(parameters);
    image = parseUpload(response.body);
  }
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 413 || /file size.*(?:large|exceed|limit)/i.test(image?.error?.message ?? '')) {
      throw new PostPhotoError('That photo is too large. Choose a smaller one and try again.');
    }
    if (/unsupported (?:image|format)|invalid image/i.test(image?.error?.message ?? '')) {
      throw new PostPhotoError('Photo storage couldn’t read that image. Try a JPEG or PNG.');
    }
    throw new PostPhotoError(`Photo storage rejected the upload (HTTP ${response.status}). Try another photo or post without it.`);
  }
  if (!image?.secure_url || (image.resource_type && image.resource_type !== 'image')) {
    throw new PostPhotoError('The uploaded photo couldn’t be read. Try a different image.');
  }

  const delivery = /^(https:\/\/[^/?#\s]+\/[^?#\s]+)([?#].*)?$/.exec(image.secure_url);
  if (!delivery) throw new PostPhotoError('The photo upload didn’t return a secure image link.');
  const [, imagePath, suffix = ''] = delivery;
  // Deliver formats like HEIC as JPEG so the same post can render on iPhone and Android.
  const displayFormat = /\.(jpe?g|png|webp|gif)$/i.exec(imagePath)?.[1].toLowerCase();
  const url = displayFormat ? image.secure_url : imagePath.replace(/\.[^./]+$/, '') + '.jpg' + suffix;
  await ResourcesApi.mediaConfirm({ url, mimeType: (displayFormat && imageMimeTypes[displayFormat]) || 'image/jpeg', kind }).catch((error: unknown) => {
    throw apiError(isAxiosError(error) ? error.response?.status : undefined, 'save the uploaded photo');
  });
  return url;
}
