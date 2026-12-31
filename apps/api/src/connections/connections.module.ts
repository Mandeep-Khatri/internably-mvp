import { Module } from '@nestjs/common';
import { ConnectionsController } from './connections.controller';
import { ConnectionsService } from './connections.service';
import { ConnectionRequestRemindersService } from './connection-request-reminders.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [ConnectionsController],
  providers: [ConnectionsService, ConnectionRequestRemindersService],
  exports: [ConnectionsService],
})
export class ConnectionsModule {}
