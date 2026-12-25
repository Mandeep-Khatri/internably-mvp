import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersService } from './users.service';
import { CompanyLogoService } from './company-logo.service';
import { UsersController } from './users.controller';

@Module({
  imports: [AuthModule],
  providers: [UsersService, CompanyLogoService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
