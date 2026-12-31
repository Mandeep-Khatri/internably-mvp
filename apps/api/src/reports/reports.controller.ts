import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CreateReportDto } from './dto/reports.dto';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('users/:id/status')
  @Header('Cache-Control', 'private, no-store')
  reportedUserStatus(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.reportsService.reportedUserStatus(user.sub, id);
  }

  @Post('users/:id')
  reportUser(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportsService.reportUser(user.sub, id, dto);
  }

  @Post('posts/:id')
  reportPost(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportsService.reportPost(user.sub, id, dto);
  }
}
