import { Injectable, NotFoundException } from '@nestjs/common';
import { ReportStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  reports() {
    return this.prisma.report.findMany({
      include: {
        reporter: {
          select: {
            id: true,
            username: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
        reportedUser: {
          select: {
            id: true,
            username: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
        post: {
          select: { id: true, authorId: true, content: true, imageUrl: true, hiddenAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateReportStatus(id: string, status: ReportStatus) {
    const report = await this.prisma.report.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');

    return this.prisma.report.update({
      where: { id },
      data: { status },
    });
  }

  async updateReportedPostVisibility(reportId: string, hidden: boolean) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: { postId: true },
    });
    const postId = report?.postId;
    if (!postId) throw new NotFoundException('Reported post not found');

    // A retry should not overwrite the original hide timestamp.
    const { count } = await this.prisma.post.updateMany({
      where: { id: postId, hiddenAt: hidden ? null : { not: null } },
      data: { hiddenAt: hidden ? new Date() : null },
    });
    if (!count) {
      const existing = await this.prisma.post.findUnique({
        where: { id: postId },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException('Reported post not found');
    }
    return { postId, hidden };
  }

  removePost(id: string) {
    return this.prisma.post.delete({ where: { id } });
  }

  manageGroups() {
    return this.prisma.group.findMany({ include: { _count: { select: { members: true, posts: true } } } });
  }

  verifyMember(userId: string, isVerified: boolean) {
    return this.prisma.user.update({ where: { id: userId }, data: { isVerified } });
  }
}
