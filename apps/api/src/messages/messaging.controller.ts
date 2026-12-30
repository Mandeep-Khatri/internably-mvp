import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  ComposeDirectDto, CreateChatGroupDto, FindMessageRecipientsDto, RespondToChatInviteDto, RespondToMessageRequestDto,
} from './dto/messaging.dto';
import { MessagingService } from './messaging.service';

@Controller('messaging')
@UseGuards(JwtAuthGuard)
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('recipients')
  recipients(@CurrentUser() user: { sub: string }, @Query() query: FindMessageRecipientsDto) {
    return this.messaging.recipients(user.sub, query.q);
  }

  @Get('requests')
  requests(@CurrentUser() user: { sub: string }) {
    return this.messaging.requests(user.sub);
  }

  @Post('direct')
  direct(@CurrentUser() user: { sub: string }, @Body() dto: ComposeDirectDto) {
    return this.messaging.direct(user.sub, dto);
  }

  @Post('groups')
  group(@CurrentUser() user: { sub: string }, @Body() dto: CreateChatGroupDto) {
    return this.messaging.createGroup(user.sub, dto);
  }

  @Post('requests/:id/respond')
  respondToMessage(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: RespondToMessageRequestDto) {
    return this.messaging.respondToMessage(user.sub, id, dto.action);
  }

  @Post('group-invites/:id/respond')
  respondToGroup(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: RespondToChatInviteDto) {
    return this.messaging.respondToGroup(user.sub, id, dto.action);
  }
}
