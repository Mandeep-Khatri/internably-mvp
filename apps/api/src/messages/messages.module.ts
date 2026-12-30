import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MessagesController } from './messages.controller';
import { MessagesGateway } from './messages.gateway';
import { MessagesService } from './messages.service';
import { MessageAccessService } from './message-access.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { MessagingController } from './messaging.controller';
import { MessagingService } from './messaging.service';
import { GroupChatGuard } from './group-chat.guard';

@Module({
  imports: [AuthModule, ConnectionsModule, NotificationsModule],
  controllers: [MessagesController, MessagingController],
  providers: [MessagesService, MessagesGateway, MessageAccessService, MessagingService, GroupChatGuard],
  exports: [MessagesService, MessagesGateway],
})
export class MessagesModule {}
