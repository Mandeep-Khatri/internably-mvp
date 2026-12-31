import { Body, Controller, Delete, Get, Header, Headers, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { SetReactionDto } from '../common/reactions';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CreateConversationDto, EditMessageDto, MarkConversationReadDto, SendGifMessageDto, SendMessageDto, SendPhotoMessageDto } from './dto/messages.dto';
import { MessagesService } from './messages.service';
import { GroupChatGuard } from './group-chat.guard';

@Controller()
@UseGuards(JwtAuthGuard, GroupChatGuard)
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @Get('conversations')
  conversations(@CurrentUser() user: { sub: string }, @Headers('x-internably-chat-groups') groups?: string) {
    return this.messagesService.conversations(user.sub, groups === '1');
  }

  @Post('conversations')
  createConversation(
    @CurrentUser() user: { sub: string },
    @Body() dto: CreateConversationDto,
  ) {
    return this.messagesService.createConversation(user.sub, dto.peerId);
  }

  @Get('conversations/:id')
  conversation(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.messagesService.conversation(user.sub, id);
  }

  @Delete('conversations/:id')
  clearConversation(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.messagesService.clearConversation(user.sub, id);
  }

  @Get('conversations/:id/messages')
  messages(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.messagesService.messages(user.sub, id);
  }

  @Post('conversations/:id/read')
  markRead(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: MarkConversationReadDto,
  ) {
    return this.messagesService.markRead(user.sub, id, dto.messageId);
  }

  @Post('conversations/:id/messages')
  sendMessage(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messagesService.sendMessage(user.sub, id, dto);
  }

  @Post('conversations/:id/photo-messages')
  sendPhoto(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: SendPhotoMessageDto) {
    return this.messagesService.sendPhoto(user.sub, id, dto);
  }

  @Post('conversations/:id/gif-messages')
  sendGif(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: SendGifMessageDto) {
    return this.messagesService.sendGif(user.sub, id, dto.gifId, dto.replyToId);
  }

  @Patch('conversations/:id/messages/:messageId')
  editMessage(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Body() dto: EditMessageDto,
  ) {
    return this.messagesService.editMessage(user.sub, id, messageId, dto);
  }

  @Delete('conversations/:id/messages/:messageId')
  deleteMessage(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('messageId') messageId: string) {
    return this.messagesService.deleteMessage(user.sub, id, messageId);
  }

  @Put('conversations/:id/messages/:messageId/reaction')
  reaction(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Body() dto: SetReactionDto,
  ) {
    return this.messagesService.react(user.sub, id, messageId, dto.kind);
  }

  @Get('conversations/:id/messages/:messageId/reactions')
  @Header('Cache-Control', 'private, no-store')
  reactions(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('messageId') messageId: string) {
    return this.messagesService.groupMessageReactions(user.sub, id, messageId);
  }

  @Get('conversations/:id/messages/:messageId/photo')
  @Header('Cache-Control', 'private, no-store')
  photo(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('messageId') messageId: string) {
    return this.messagesService.photo(user.sub, id, messageId);
  }
}
