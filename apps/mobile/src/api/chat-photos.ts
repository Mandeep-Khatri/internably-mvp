import { isAxiosError } from 'axios';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { api } from './client';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_CAMERA_PHOTO_EDGE = 1600;
const MAX_GROUP_PHOTO_EDGE = 512;

export type ChatPhotoDraft = { uri: string; base64: string };
type ChatPhotoResponse = { mimeType: 'image/jpeg' | 'image/png'; width: number; height: number; base64: string };

export async function chooseChatPhoto(): Promise<ChatPhotoDraft | undefined> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.7,
    base64: true,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  }).catch(() => { throw new Error('Couldn’t open the photo library. Check photo access and try again.'); });
  if (result.canceled) return;
  const asset = result.assets[0];
  return photoDraft(asset?.uri, asset?.base64);
}

export async function takeChatPhoto(): Promise<ChatPhotoDraft | undefined> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error(permission.canAskAgain
      ? 'Allow camera access to take a photo, or choose one from your library.'
      : 'Camera access is off. Enable it in your device settings to take a photo.');
  }

  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
    .catch(() => { throw new Error('Couldn’t open the camera. You can still choose a photo from your library.'); });
  if (result.canceled) return;
  const asset = result.assets[0];
  if (!asset?.uri) throw new Error('Couldn’t read that photo. Try taking it again.');
  return resizePhoto(asset, MAX_CAMERA_PHOTO_EDGE);
}

export async function chooseGroupPhoto(): Promise<ChatPhotoDraft | undefined> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  }).catch(() => { throw new Error('Couldn’t open the photo library. Check photo access and try again.'); });
  if (result.canceled) return;
  const asset = result.assets[0];
  if (!asset?.uri) throw new Error('Couldn’t read that photo. Choose another one.');
  return resizePhoto(asset, MAX_GROUP_PHOTO_EDGE);
}

async function resizePhoto(asset: ImagePicker.ImagePickerAsset, maxEdge: number) {
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    if (Math.max(asset.width, asset.height) > maxEdge) {
      context.resize(asset.width >= asset.height ? { width: maxEdge } : { height: maxEdge });
    }
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.75, base64: true })
      .finally(() => image.release());
    return photoDraft(saved.uri, saved.base64);
  } finally {
    context.release();
  }
}

function photoDraft(uri?: string, base64?: string | null): ChatPhotoDraft {
  if (!uri || !base64) throw new Error('Couldn’t read that photo. Choose another one.');
  const size = Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (size > MAX_PHOTO_BYTES) throw new Error('That photo is too large. Choose a photo under 2 MB.');
  if (!base64.startsWith('/9j/') && !base64.startsWith('iVBORw0KGgo')) {
    throw new Error('Choose a JPEG or PNG photo.');
  }
  return { uri, base64 };
}

export async function sendChatPhoto<Message>(conversationId: string, content: string, photo: ChatPhotoDraft, replyToId?: string) {
  return (await api.post<Message>(`/conversations/${encodeURIComponent(conversationId)}/photo-messages`, {
    content,
    imageBase64: photo.base64,
    ...(replyToId && { replyToId }),
  }, { timeout: 30_000 })).data;
}

export async function getChatPhoto(conversationId: string, messageId: string, signal: AbortSignal) {
  const { data } = await api.get<ChatPhotoResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/photo`,
    { signal },
  );
  if (data.mimeType !== 'image/jpeg' && data.mimeType !== 'image/png') throw new Error('Invalid chat photo');
  return { uri: `data:${data.mimeType};base64,${data.base64}`, width: data.width, height: data.height };
}

export function chatPhotoSendError(error: unknown) {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 413) return 'That photo is too large. Choose a photo under 2 MB.';
  if (status === 400) return 'This photo couldn’t be sent. Try a smaller JPEG or PNG.';
  if (status === 401) return 'Sign back in before sending a photo.';
  if (status === 403) return 'You can’t send photos in this conversation.';
  if (status === 404) return 'Photo messages are unavailable in this chat.';
  return 'Photo wasn’t sent. Your preview is still here; try again.';
}
