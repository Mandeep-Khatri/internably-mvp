import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

export const CHAT_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const CHAT_PHOTO_MAX_BASE64 = Math.ceil(CHAT_PHOTO_MAX_BYTES / 3) * 4;
export const CHAT_PHOTO_JSON_LIMIT = CHAT_PHOTO_MAX_BASE64 + 32 * 1024;
const MAX_PIXELS = 24_000_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SIZE_MARKERS = [0xc0, 0xc1, 0xc2];

function jpegSize(data: Buffer) {
  if (data.length < 8 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return;
  let offset = 2;
  let size: { width: number; height: number } | undefined;
  while (offset + 4 <= data.length && data[offset++] === 0xff) {
    while (data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if (offset + 2 > data.length) break;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) break;
    if (marker === 0xda) return size && offset + length < data.length - 2 ? size : undefined;
    if (JPEG_SIZE_MARKERS.includes(marker) && length >= 8) {
      size = { height: data.readUInt16BE(offset + 3), width: data.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
}

export function decodeChatPhoto(base64: string) {
  if (typeof base64 !== 'string' || !base64) throw new BadRequestException('A photo is required');
  if (base64.length > CHAT_PHOTO_MAX_BASE64) throw new PayloadTooLargeException('Photo must be 2 MB or smaller');
  if (base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new BadRequestException('Invalid photo data');
  const data = Buffer.from(base64, 'base64');
  if (data.length > CHAT_PHOTO_MAX_BYTES) throw new PayloadTooLargeException('Photo must be 2 MB or smaller');
  if (data.toString('base64') !== base64) throw new BadRequestException('Invalid photo data');

  const isPng = data.length >= 45 && data.subarray(0, 8).equals(PNG_SIGNATURE)
    && data.readUInt32BE(8) === 13 && data.toString('ascii', 12, 16) === 'IHDR'
    && data.toString('ascii', data.length - 8, data.length - 4) === 'IEND';
  const size = isPng ? { width: data.readUInt32BE(16), height: data.readUInt32BE(20) } : jpegSize(data);
  if (!size) throw new BadRequestException('Choose a JPEG or PNG photo');
  if (!size.width || !size.height || size.width * size.height > MAX_PIXELS) {
    throw new BadRequestException('Photo dimensions are too large or invalid');
  }
  return { data, ...size, mimeType: isPng ? 'image/png' : 'image/jpeg' };
}
