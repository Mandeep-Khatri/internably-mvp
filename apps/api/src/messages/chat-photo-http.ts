import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';
import { CHAT_PHOTO_JSON_LIMIT } from './chat-photo';

export function registerChatPhotoBodyParser(app: Pick<INestApplication, 'use'>) {
  // Limit the larger parser to routes that accept photo uploads.
  const parser = json({ limit: CHAT_PHOTO_JSON_LIMIT, inflate: false });
  // Nest detects preinstalled global parsers by name; this route-only wrapper must have its own name.
  const parseChatPhoto: RequestHandler = (request, response, next) => parser(request, response, next);
  app.use(/^\/api\/conversations\/[^/]+\/photo-messages\/?$/i, parseChatPhoto);
  app.use(/^\/api\/messaging\/groups\/[^/]+\/?$/i, parseChatPhoto);
}
