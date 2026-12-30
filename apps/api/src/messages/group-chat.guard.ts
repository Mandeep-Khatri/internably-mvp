import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class GroupChatGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const id = request.params.id;
    if (typeof id !== 'string' || request.get('X-Internably-Chat-Groups') === '1') return true;
    // Older apps present every conversation as a private chat.
    const group = await this.prisma.conversation.findFirst({ where: { id, groupKey: { not: null } }, select: { id: true } });
    if (group) throw new NotFoundException('Conversation not found');
    return true;
  }
}
