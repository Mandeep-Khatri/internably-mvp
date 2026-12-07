import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { CHAT_PHOTO_MAX_BASE64, decodeChatPhoto } from './chat-photo';

const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

describe('Chat photo validation', () => {
  it('reads the actual dimensions and MIME type of a JPEG', () => {
    expect(decodeChatPhoto(JPEG)).toMatchObject({ mimeType: 'image/jpeg', width: 2, height: 1 });
  });

  it('rejects an oversized payload or a non-photo', () => {
    expect(() => decodeChatPhoto('A'.repeat(CHAT_PHOTO_MAX_BASE64 + 4))).toThrow(PayloadTooLargeException);
    expect(() => decodeChatPhoto('bm90IGFuIGltYWdl')).toThrow(BadRequestException);
  });

  it('rejects invalid encoding and photos above the pixel limit', () => {
    expect(() => decodeChatPhoto(JPEG + '    ')).toThrow(BadRequestException);
    const large = Buffer.from(JPEG, 'base64');
    const header = large.indexOf(Buffer.from([0xff, 0xc0]));
    large.writeUInt16BE(6000, header + 5);
    large.writeUInt16BE(6000, header + 7);
    expect(() => decodeChatPhoto(large.toString('base64'))).toThrow(BadRequestException);
  });
});
