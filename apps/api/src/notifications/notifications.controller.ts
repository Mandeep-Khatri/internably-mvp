import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { NotificationsService } from './notifications.service';
import { RegisterPushTokenDto, RemovePushTokenDto } from './dto/push-token.dto';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }, @Headers('x-internably-chat-groups') groups?: string) {
    return this.notificationsService.list(user.sub, groups === '1');
  }

  @Patch(':id/read')
  read(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.notificationsService.read(user.sub, id);
  }

  @Patch('read-all')
  readAll(@CurrentUser() user: { sub: string }) {
    return this.notificationsService.readAll(user.sub);
  }

  @Post(['push-device', 'push-token'])
  registerPushToken(@CurrentUser() user: { sub: string; sid?: string }, @Body() dto: RegisterPushTokenDto,
    @Headers('x-internably-chat-groups') groups?: string) {
    return this.notificationsService.registerPushToken(user.sub, user.sid, dto.token, dto.platform, groups === '1');
  }

  @Delete('push-token')
  removePushToken(@CurrentUser() user: { sub: string }, @Body() dto: RemovePushTokenDto) {
    return this.notificationsService.removePushToken(user.sub, dto.token);
  }
}
