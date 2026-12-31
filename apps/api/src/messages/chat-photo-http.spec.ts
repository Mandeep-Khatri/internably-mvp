import { Body, Controller, INestApplication, Patch, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CHAT_PHOTO_JSON_LIMIT } from './chat-photo';
import { registerChatPhotoBodyParser } from './chat-photo-http';

@Controller()
class PhotoParserProbe {
  @Post(['conversations/:id/photo-messages', 'normal'])
  send(@Body('imageBase64') imageBase64: string) {
    return { size: imageBase64.length };
  }

  @Patch(['messaging/groups/:id', 'messaging/groups/:id/notifications'])
  edit(@Body('imageBase64') imageBase64: string) {
    return { size: imageBase64.length };
  }
}

describe('Chat photo upload body limits', () => {
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [PhotoParserProbe] }).compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    registerChatPhotoBodyParser(app);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  afterAll(async () => { await app?.close(); });

  function request(path: string, size: number, method = 'POST') {
    return fetch(url + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: 'A'.repeat(size) }),
    });
  }

  it('allows photo-size JSON only on the dedicated route', async () => {
    const photo = await request('conversations/thread-1/photo-messages', 130_000);
    expect(photo.status).toBe(201);
    await expect(photo.json()).resolves.toEqual({ size: 130_000 });
    const normal = await request('normal', 130_000);
    expect(normal.status).toBe(413);
    await normal.body?.cancel();
    const small = await request('normal', 32);
    expect(small.status).toBe(201);
    await small.body?.cancel();
  });

  it('allows large group photos and keeps the regular limit on the mute endpoint', async () => {
    const photo = await request('messaging/groups/group-1', 130_000, 'PATCH');
    expect(photo.status).toBe(200);
    await expect(photo.json()).resolves.toEqual({ size: 130_000 });
    const mute = await request('messaging/groups/group-1/notifications', 130_000, 'PATCH');
    expect(mute.status).toBe(413);
    await mute.body?.cancel();
  });

  it('still rejects oversized photo uploads', async () => {
    const response = await request('conversations/thread-1/photo-messages', CHAT_PHOTO_JSON_LIMIT);
    expect(response.status).toBe(413);
    await response.body?.cancel();
  });
});
