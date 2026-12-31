import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  AddChatGroupMembersDto, ComposeDirectDto, CreateChatGroupDto, FindMessageRecipientsDto, GroupNotificationsDto,
  RespondToChatInviteDto, RespondToMessageRequestDto, UpdateChatGroupDto,
} from './dto/messaging.dto';
import { MessagingService } from './messaging.service';

@Controller('messaging')
@UseGuards(JwtAuthGuard)
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('recipients')
  recipients(@CurrentUser() user: { sub: string }, @Query() query: FindMessageRecipientsDto) {
    return this.messaging.recipients(user.sub, query.q, query.groupId);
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

  @Get('groups/:id')
  groupInfo(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.messaging.groupInfo(user.sub, id);
  }

  @Patch('groups/:id')
  updateGroup(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateChatGroupDto) {
    return this.messaging.updateGroup(user.sub, id, dto);
  }

  @Get('groups/:id/photos/:photoId')
  @Header('Cache-Control', 'private, no-store')
  groupPhoto(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('photoId') photoId: string) {
    return this.messaging.groupPhoto(user.sub, id, photoId);
  }

  @Patch('groups/:id/notifications')
  setGroupNotifications(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: GroupNotificationsDto) {
    return this.messaging.setGroupNotifications(user.sub, id, dto.muted);
  }

  @Post('groups/:id/members')
  addGroupMembers(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: AddChatGroupMembersDto) {
    return this.messaging.addGroupMembers(user.sub, id, dto.recipientIds);
  }

  @Delete('groups/:id/members/:memberId')
  removeGroupMember(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Param('memberId') memberId: string) {
    return this.messaging.removeGroupMember(user.sub, id, memberId);
  }

  @Post('groups/:id/leave')
  leaveGroup(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.messaging.leaveGroup(user.sub, id);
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
